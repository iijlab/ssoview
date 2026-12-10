// @vitest-environment happy-dom

/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { getSamlLogTypesByInitiator } from "@/core/sso/sso-flow.ts";
import { buildSessionDataFromFlowData } from "@/report-page/app-builders.ts";
import { type FlowData } from "@/report-page/common/types.ts";
import { Content } from "@/report-page/content/content.tsx";
import { buildSampleFlowData } from "@/report-page/dev/sample-flow.ts";
import { Sidebar } from "@/report-page/sidebar/sidebar.tsx";
import {
  getArrowNumbers,
  getHttpDetailsNumbers,
  getRowValue,
} from "@/test-support/report-page-screen.ts";

afterEach(cleanup);

async function renderReportPage(flowData: FlowData) {
  const sessionData = await buildSessionDataFromFlowData(flowData);
  if (sessionData instanceof Error) {
    throw sessionData;
  }
  const { httpMessageRecord, ssoFlow, authnRequestXml, responseXml } = sessionData;
  const sidebar = render(
    <Sidebar
      httpMessageRecord={httpMessageRecord}
      ssoFlow={ssoFlow}
      activeSectionId="session-summary"
      onLogoClick={() => {}}
      onArrowClick={() => {}}
    />,
  ).container;
  const content = render(
    <Content
      httpMessageRecord={httpMessageRecord}
      ssoFlow={ssoFlow}
      authnRequestXml={authnRequestXml}
      responseXml={responseXml}
      sectionRefs={{ current: {} }}
    />,
  ).container;
  return { sidebar: within(sidebar), content: within(content) };
}

function getSection(heading: string) {
  const sectionHeading = screen.getByRole("heading", { level: 3, name: heading });
  return within(sectionHeading.parentElement!);
}

function getSamlResponseSection() {
  const samlResponseHeading = screen.getByRole("heading", { level: 2, name: "SAML Response" });
  return within(samlResponseHeading.parentElement!.querySelector("section")!);
}

describe("Flow Type", () => {
  it("shows SP-Initiated SSO for a flow the SP started", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData(null));

    expect(getRowValue(content, "Flow Type")).toBe("SP-Initiated SSO");
  });

  it("shows IdP-Initiated SSO for a flow the IdP started", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData("idp-initiated"));

    expect(getRowValue(content, "Flow Type")).toBe("IdP-Initiated SSO");
  });
});

describe("Warnings", () => {
  const recordingEndedEarly = "Recording ended early";
  const someMessagesNotRecorded = "Some messages not recorded";

  function getWarningTitles() {
    return getSection("Warnings")
      .getAllByRole("heading", { level: 4 })
      .map((title) => title.textContent);
  }

  it("shows no warnings for a flow without a problem", async () => {
    await renderReportPage(await buildSampleFlowData(null));

    expect(screen.queryByRole("heading", { level: 3, name: "Warnings" })).toBeNull();
  });

  it("shows the warning and its description for missing messages", async () => {
    await renderReportPage(await buildSampleFlowData("missing-3"));

    const warnings = getSection("Warnings");
    expect(getWarningTitles()).toEqual([someMessagesNotRecorded]);
    expect(
      warnings.getByText(
        "Some SAML messages that this SSO flow should include are missing from the recording.",
      ),
    ).toBeTruthy();
  });

  it("shows the warning and its description for a recording that ended early", async () => {
    await renderReportPage(await buildSampleFlowData("recording-ended-early"));

    const warnings = getSection("Warnings");
    expect(getWarningTitles()).toEqual([recordingEndedEarly]);
    expect(
      warnings.getByText(
        "Recording stopped before this SSO flow finished, because the tab was closed, the debugger was detached, or another extension's frame was loaded in the tab.",
      ),
    ).toBeTruthy();
  });

  it("lists the recording that ended early before the missing messages", async () => {
    const flowData = await buildSampleFlowData("recording-ended-early");
    await renderReportPage({
      ...flowData,
      samlLogs: flowData.samlLogs.filter((l) => l.type !== "IncomingSamlAuthnRequest"),
    });

    expect(getWarningTitles()).toEqual([recordingEndedEarly, someMessagesNotRecorded]);
  });

  it("shows the warning and its description for a weak signature algorithm", async () => {
    await renderReportPage(await buildSampleFlowData("weak-signature"));

    const warnings = getSection("Warnings");
    expect(getWarningTitles()).toEqual(["Weak signature algorithm"]);
    expect(
      warnings.getByText(
        "A signature in the SAML messages uses SHA-1, which is no longer considered secure.",
      ),
    ).toBeTruthy();
  });

  it("lists the weak signature algorithm before the recording that ended early", async () => {
    const flowData = await buildSampleFlowData("weak-signature");
    const { tracingLifecycleEvents } = await buildSampleFlowData("recording-ended-early");
    await renderReportPage({
      ...flowData,
      samlLogs: flowData.samlLogs.filter((l) => l.type !== "AuthenticatedResourceResponse"),
      tracingLifecycleEvents,
    });

    expect(getWarningTitles()).toEqual(["Weak signature algorithm", recordingEndedEarly]);
  });

  it("shows the warnings between the summary heading and the session result", async () => {
    await renderReportPage(await buildSampleFlowData("recording-ended-early"));

    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings.slice(0, 4)).toEqual([
      "Single Sign-On Session Summary",
      "Warnings",
      recordingEndedEarly,
      "Session Result",
    ]);
  });
});

describe("HTTP messages that were not recorded", () => {
  it("leaves the slot of a missing HTTP message empty and keeps the slot numbers", async () => {
    const { sidebar, content } = await renderReportPage(await buildSampleFlowData("missing-3"));

    expect(getArrowNumbers(sidebar)).toEqual(["1", "2", "4", "5", "6"]);
    expect(getHttpDetailsNumbers(content)).toEqual(["1", "2", "4", "5", "6"]);
  });

  it("numbers every slot when all HTTP messages were recorded", async () => {
    const { sidebar, content } = await renderReportPage(await buildSampleFlowData(null));

    expect(getArrowNumbers(sidebar)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(getHttpDetailsNumbers(content)).toEqual(["1", "2", "3", "4", "5", "6"]);
  });
});

describe("user authentication band", () => {
  it("draws the band in an SP Initiated SSO", async () => {
    const { sidebar } = await renderReportPage(await buildSampleFlowData(null));

    expect(sidebar.getByText("User Authentication")).toBeTruthy();
  });

  it("draws no band in an IdP Initiated SSO", async () => {
    const { sidebar } = await renderReportPage(await buildSampleFlowData("idp-initiated"));

    expect(sidebar.queryByText("User Authentication")).toBeNull();
  });
});

describe("date and time", () => {
  it("shows the arrows and the start and end of the flow in the viewer's time zone", async () => {
    const flowData = await buildSampleFlowData(null);
    expect(flowData.httpMessages.at(0)?.observedAt).toBe("2004-12-05T09:21:58.000Z");
    expect(flowData.httpMessages.at(-1)?.observedAt).toBe("2004-12-05T09:22:05.500Z");
    const { sidebar, content } = await renderReportPage(flowData);

    expect(sidebar.getByText("2004-12-05 14:51:58.000")).toBeTruthy();
    expect(sidebar.getByText("2004-12-05 14:52:05.500")).toBeTruthy();
    expect(getRowValue(content, "Session Start Time")).toBe("2004-12-05 14:51:58.000 +05:30");
    expect(getRowValue(content, "Session End Time")).toBe("2004-12-05 14:52:05.500 +05:30");
  });

  it("shows a value that cannot be read as a date and time as recorded", async () => {
    const flowData = await buildSampleFlowData(null);
    const firstHttpMessage = flowData.httpMessages[0]!;
    const unreadable = "not a date";
    firstHttpMessage.observedAt = unreadable;
    for (const samlLog of flowData.samlLogs) {
      if (samlLog.httpMessageId === firstHttpMessage.id) {
        samlLog.observedAt = unreadable;
      }
    }
    const { sidebar, content } = await renderReportPage(flowData);

    expect(sidebar.getByText(unreadable)).toBeTruthy();
    expect(getRowValue(content, "Session Start Time")).toBe(unreadable);
  });

  it("does not convert dates and times inside messages", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData(null));

    expect(content.getAllByText("Sun, 05 Dec 2004 09:22:05 GMT").length).toBeGreaterThan(0);
    expect(getRowValue(getSamlResponseSection(), "IssueInstant")).toBe("2004-12-05T09:22:05Z");
  });
});

describe("sequence diagram", () => {
  it("shows the user, the SP host and the IdP host as the columns", async () => {
    const { sidebar } = await renderReportPage(await buildSampleFlowData(null));

    expect(sidebar.getByText("User")).toBeTruthy();
    expect(sidebar.getByText("sp.example.com")).toBeTruthy();
    expect(sidebar.getByText("idp.example.org")).toBeTruthy();
  });

  it("shows <unknown> for a host the records do not tell", async () => {
    const { sidebar: withoutIdp } = await renderReportPage(await buildSampleFlowData("step2"));
    expect(withoutIdp.getByText("sp.example.com")).toBeTruthy();
    expect(withoutIdp.getByText("<unknown>")).toBeTruthy();
    cleanup();

    const { sidebar: withoutSp } = await renderReportPage(
      await buildSampleFlowData("missing-1,2,4,5,6"),
    );
    expect(withoutSp.getByText("idp.example.org")).toBeTruthy();
    expect(withoutSp.getByText("<unknown>")).toBeTruthy();
  });

  it("summarizes a request by its method, path and query, and a response by its status", async () => {
    const flowData = await buildSampleFlowData(null);
    const idpRequestUrl = flowData.httpMessages[2]!.url;
    const idpOrigin = "https://idp.example.org";
    expect(idpRequestUrl.startsWith(`${idpOrigin}/SAML2/SSO/Redirect?SAMLRequest=`)).toBe(true);
    const { sidebar } = await renderReportPage(flowData);

    expect(sidebar.getByText("GET /SAML2/resource")).toBeTruthy();
    expect(sidebar.getByText("302 Found")).toBeTruthy();
    expect(sidebar.getByText(`GET ${idpRequestUrl.slice(idpOrigin.length)}`)).toBeTruthy();
    expect(sidebar.getByText("POST /SAML2/SSO/POST")).toBeTruthy();
    expect(sidebar.getAllByText("200 OK")).toHaveLength(2);
  });

  it("labels the SAML messages whose two HTTP messages were both recorded", async () => {
    const { sidebar } = await renderReportPage(await buildSampleFlowData(null));

    expect(sidebar.getByText("SAML AuthnRequest")).toBeTruthy();
    expect(sidebar.getByText("SAML Response")).toBeTruthy();
  });

  async function renderSidebarWithout(...missing: SamlLog["type"][]) {
    const slotTypes = getSamlLogTypesByInitiator("sp");
    const slotNumbers = slotTypes.map((_, i) => String(i + 1));
    const missingNumbers = missing.map((type) => String(slotTypes.indexOf(type) + 1));
    const { sidebar } = await renderReportPage(
      await buildSampleFlowData(`missing-${missingNumbers.join(",")}`),
    );
    expect(getArrowNumbers(sidebar)).toEqual(
      slotNumbers.filter((number) => !missingNumbers.includes(number)),
    );
    return sidebar;
  }

  it.each([
    [["IncomingSamlAuthnRequest"], "SAML AuthnRequest", "SAML Response"],
    [["OutgoingSamlAuthnRequest"], "SAML AuthnRequest", "SAML Response"],
    [["IncomingSamlResponse"], "SAML Response", "SAML AuthnRequest"],
    [["OutgoingSamlResponse"], "SAML Response", "SAML AuthnRequest"],
  ] as const)(
    "labels the SAML message also when only the HTTP message of %s is missing",
    async (missing, label, otherLabel) => {
      const sidebar = await renderSidebarWithout(...missing);

      expect(sidebar.getByText(label)).toBeTruthy();
      expect(sidebar.getByText(otherLabel)).toBeTruthy();
    },
  );

  it.each([
    [
      ["IncomingSamlAuthnRequest", "OutgoingSamlAuthnRequest"],
      "SAML AuthnRequest",
      "SAML Response",
    ],
    [["IncomingSamlResponse", "OutgoingSamlResponse"], "SAML Response", "SAML AuthnRequest"],
  ] as const)(
    "draws no SAML message when the HTTP messages of %j are missing",
    async (missing, label, otherLabel) => {
      const sidebar = await renderSidebarWithout(...missing);

      expect(sidebar.queryByText(label)).toBeNull();
      expect(sidebar.getByText(otherLabel)).toBeTruthy();
    },
  );

  it("lays out the slots of an IdP Initiated SSO with only the SAML Response", async () => {
    const { sidebar } = await renderReportPage(await buildSampleFlowData("idp-initiated"));

    expect(getArrowNumbers(sidebar)).toEqual(["1", "2", "3"]);
    expect(sidebar.queryByText("SAML AuthnRequest")).toBeNull();
    expect(sidebar.getByText("SAML Response")).toBeTruthy();
  });

  it("lays out the SP Initiated slots and draws the band once the AuthnRequest reached the IdP", async () => {
    const { sidebar } = await renderReportPage(await buildSampleFlowData("step3"));

    expect(getArrowNumbers(sidebar)).toEqual(["1", "2", "3"]);
    expect(sidebar.getByText("User Authentication")).toBeTruthy();
  });

  it("draws the band when only a message after the AuthnRequest to the IdP was recorded", async () => {
    const { sidebar } = await renderReportPage(await buildSampleFlowData("missing-3"));

    expect(getArrowNumbers(sidebar)).toEqual(["1", "2", "4", "5", "6"]);
    expect(sidebar.getByText("User Authentication")).toBeTruthy();
  });

  it("draws no band before the AuthnRequest reached the IdP", async () => {
    const { sidebar } = await renderReportPage(await buildSampleFlowData("step2"));

    expect(getArrowNumbers(sidebar)).toEqual(["1", "2"]);
    expect(sidebar.queryByText("User Authentication")).toBeNull();
  });
});
