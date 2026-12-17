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
import samlAuthnRequestXmlRaw from "@/report-page/dev/authn-request.xml?raw";
import samlFailureResponseXmlRaw from "@/report-page/dev/response-failure.xml?raw";
import samlSuccessResponseXmlRaw from "@/report-page/dev/response-success.xml?raw";
import { buildSampleFlowData } from "@/report-page/dev/sample-flow.ts";
import { Sidebar } from "@/report-page/sidebar/sidebar.tsx";
import {
  getArrowNumbers,
  getHttpDetailsNumbers,
  getRowValue,
  getSessionResult,
  type Scope,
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

function replaceAssertionWithEncryptedAssertions(responseXml: string, count: number): string {
  const encryptedAssertion =
    '<saml:EncryptedAssertion><xenc:EncryptedData xmlns:xenc="http://www.w3.org/2001/04/xmlenc#">' +
    "<xenc:CipherData><xenc:CipherValue>Y2lwaGVy</xenc:CipherValue></xenc:CipherData>" +
    "</xenc:EncryptedData></saml:EncryptedAssertion>";
  return responseXml.replace(
    /<saml:Assertion[\s\S]*<\/saml:Assertion>/,
    encryptedAssertion.repeat(count),
  );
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

describe("encrypted assertion", () => {
  it("shows that the assertion is encrypted in place of N/A and counts EncryptedAssertion", async () => {
    const responseXml = replaceAssertionWithEncryptedAssertions(
      samlSuccessResponseXmlRaw.trim(),
      2,
    );
    const { content } = await renderReportPage(await buildSampleFlowData(null, responseXml));

    expect(getRowValue(content, "User ID")).toBe("Encrypted (decryption not supported)");
    expect(getRowValue(content, "Authentication Method")).toBe(
      "Encrypted (decryption not supported)",
    );
    expect(getRowValue(getSamlResponseSection(), "EncryptedAssertion")).toBe("2");
  });

  it("shows N/A when the Response has neither Assertion nor EncryptedAssertion", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData("failure"));

    expect(getRowValue(content, "User ID")).toBe("N/A");
    expect(getRowValue(content, "Authentication Method")).toBe("N/A");
  });

  it("shows the plain assertion when the Response also has an EncryptedAssertion", async () => {
    const encryptedAssertionXml = replaceAssertionWithEncryptedAssertions(
      samlSuccessResponseXmlRaw.trim(),
      1,
    ).match(/<saml:EncryptedAssertion>[\s\S]*<\/saml:EncryptedAssertion>/)![0];
    const responseXml = samlSuccessResponseXmlRaw
      .trim()
      .replace("</samlp:Response>", `${encryptedAssertionXml}</samlp:Response>`);
    const { content } = await renderReportPage(await buildSampleFlowData(null, responseXml));

    expect(getRowValue(content, "User ID")).toBe("3f7b3dcf-1674-4ecd-92c8-1544f346baf8");
    expect(getRowValue(content, "Authentication Method")).toBe(
      "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport",
    );
    expect(getRowValue(getSamlResponseSection(), "EncryptedAssertion")).toBe("1");
  });
});

describe("StatusMessage and StatusDetail", () => {
  const statusMessage = "The password is wrong.\nTry again later.";
  const statusDetailContent = "secret-status-detail";
  const statusMessageXml = `<samlp:StatusMessage>${statusMessage}</samlp:StatusMessage>`;
  const statusDetailXml = `<samlp:StatusDetail><Cause>${statusDetailContent}</Cause></samlp:StatusDetail>`;

  function makeFailureResponseXml(statusChildrenXml: string): string {
    return samlFailureResponseXmlRaw
      .trim()
      .replace("</samlp:Status>", `${statusChildrenXml}</samlp:Status>`);
  }

  it("shows the StatusMessage under the Session Result, keeping its line break", async () => {
    const responseXml = makeFailureResponseXml(statusMessageXml + statusDetailXml);
    const { content } = await renderReportPage(await buildSampleFlowData("failure", responseXml));

    const sessionResult = getSection("Session Result");
    const line = sessionResult.getByText(/^StatusMessage:/);
    expect(line.textContent).toBe(`StatusMessage: ${statusMessage}`);
    expect(content.getAllByText(/^StatusMessage:/)).toHaveLength(1);
  });

  it("shows the StatusMessage and the presence of StatusDetail, not its content, in the Status section", async () => {
    const responseXml = makeFailureResponseXml(statusMessageXml + statusDetailXml);
    await renderReportPage(await buildSampleFlowData("failure", responseXml));

    const status = getSection("Status");
    expect(getRowValue(status, "StatusMessage")).toBe(statusMessage);
    expect(getRowValue(status, "StatusDetail")).toBe("Present (content not displayed)");
    expect(status.queryByText(statusDetailContent, { exact: false })).toBeNull();
  });

  it("shows only the StatusMessage when the Status has no StatusDetail", async () => {
    const responseXml = makeFailureResponseXml(statusMessageXml);
    await renderReportPage(await buildSampleFlowData("failure", responseXml));

    const status = getSection("Status");
    expect(getRowValue(status, "StatusMessage")).toBe(statusMessage);
    expect(status.queryByText("StatusDetail", { selector: "td" })).toBeNull();
  });

  it("shows only the presence of StatusDetail when the Status has no StatusMessage", async () => {
    const responseXml = makeFailureResponseXml(statusDetailXml);
    const { content } = await renderReportPage(await buildSampleFlowData("failure", responseXml));

    const status = getSection("Status");
    expect(getRowValue(status, "StatusDetail")).toBe("Present (content not displayed)");
    expect(status.queryByText("StatusMessage", { selector: "td" })).toBeNull();
    expect(content.queryByText(/^StatusMessage:/)).toBeNull();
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

describe("HTTP details", () => {
  function getHttpDetailsSection(content: Scope, sequenceNumber: number) {
    const heading = content.getByRole("heading", {
      level: 2,
      name: new RegExp(`^${sequenceNumber}\\D.*HTTP (Request|Response)$`),
    });
    return { heading, section: within(heading.parentElement!) };
  }

  function getHeaders(section: Scope): { name: string; value: string }[] {
    const headersHeading = section.getByRole("heading", { level: 3, name: "Headers" });
    return Array.from(headersHeading.parentElement!.querySelectorAll("tr"), (tr) => ({
      name: tr.cells[0]?.textContent ?? "",
      value: tr.cells[1]?.textContent ?? "",
    }));
  }

  const asRecorded = { normalizer: (text: string) => text };

  it("shows the method, the URL, the headers and the body of a request", async () => {
    const flowData = await buildSampleFlowData(null);
    const request = flowData.httpMessages[4]!;
    expect(request.type).toBe("Request");
    const { content } = await renderReportPage(flowData);

    const { heading, section } = getHttpDetailsSection(content, 5);
    expect(heading.textContent).toMatch(/HTTP Request$/);
    expect(section.getByText("POST")).toBeTruthy();
    expect(section.getByText("https://sp.example.com/SAML2/SSO/POST")).toBeTruthy();
    expect(getHeaders(section)).toEqual(request.headers);
    expect(section.getByText(request.body!, asRecorded)).toBeTruthy();
  });

  it("shows the URL of a request with its query as recorded, without decoding the SAML message", async () => {
    const flowData = await buildSampleFlowData(null);
    const request = flowData.httpMessages[2]!;
    expect(request.url).toContain("?SAMLRequest=");
    const { content } = await renderReportPage(flowData);

    const { section } = getHttpDetailsSection(content, 3);
    expect(section.getByText(request.url)).toBeTruthy();
    expect(section.queryByText(/AuthnRequest/)).toBeNull();
  });

  it("shows the status, the request it answers, the headers in recorded order and the body of a response", async () => {
    const flowData = await buildSampleFlowData(null);
    const response = flowData.httpMessages[3]!;
    expect(response.type).toBe("Response");
    const { content } = await renderReportPage(flowData);

    const { heading, section } = getHttpDetailsSection(content, 4);
    expect(heading.textContent).toMatch(/HTTP Response$/);
    expect(section.getByText("200")).toBeTruthy();
    expect(section.getByText("OK")).toBeTruthy();
    const responseTo = section.getByText("Response to:").parentElement!;
    expect(within(responseTo).getByText("GET")).toBeTruthy();
    expect(within(responseTo).getByText(response.url)).toBeTruthy();
    expect(getHeaders(section)).toEqual(response.headers);
    expect(section.getByText(response.body!, asRecorded)).toBeTruthy();
  });

  it("shows only the status code when SSOView has no word for its meaning", async () => {
    const flowData = await buildSampleFlowData(null);
    const response = flowData.httpMessages[5]!;
    if (response.type !== "Response") throw new Error("Expected a response");
    response.statusCode = 299;
    const { content } = await renderReportPage(flowData);

    const { section } = getHttpDetailsSection(content, 6);
    expect(section.getByText("299").parentElement!.textContent).toBe("299");
  });

  it("shows that the body is not captured in place of the body of a redirect response", async () => {
    const flowData = await buildSampleFlowData(null);
    const response = flowData.httpMessages[1]!;
    expect(response.type === "Response" && response.statusCode).toBe(302);
    const { content } = await renderReportPage(flowData);

    const { section } = getHttpDetailsSection(content, 2);
    expect(section.getByText("Found")).toBeTruthy();
    expect(getHeaders(section)).toEqual(response.headers);
    expect(section.getByText("The body of a redirect response is not captured.")).toBeTruthy();
  });

  it("shows that the body was not recorded for a response other than a redirect", async () => {
    const flowData = await buildSampleFlowData(null);
    const response = flowData.httpMessages[3]!;
    if (response.type !== "Response") throw new Error("Expected a response");
    response.body = undefined;
    const { content } = await renderReportPage(flowData);

    const { section } = getHttpDetailsSection(content, 4);
    expect(section.getByText("200")).toBeTruthy();
    expect(section.getByText("The body was not recorded.")).toBeTruthy();
    expect(section.queryByText("The body of a redirect response is not captured.")).toBeNull();
  });

  it("shows that the body was not recorded for a request", async () => {
    const flowData = await buildSampleFlowData(null);
    const request = flowData.httpMessages[4]!;
    request.body = undefined;
    const { content } = await renderReportPage(flowData);

    const { section } = getHttpDetailsSection(content, 5);
    expect(section.getByText("The body was not recorded.")).toBeTruthy();
    expect(section.queryByText("The body of a redirect response is not captured.")).toBeNull();
  });

  it("shows one of the HTTP messages recorded for the same slot", async () => {
    const flowData = await buildSampleFlowData(null);
    const first = flowData.httpMessages[0]!;
    const second = { ...first, id: "msg-001-again", url: "https://sp.example.com/SAML2/again" };
    const samlLog = flowData.samlLogs.find((l) => l.httpMessageId === first.id)!;
    flowData.httpMessages.push(second);
    flowData.samlLogs.push({ ...samlLog, id: "saml-log-again", httpMessageId: second.id });
    const { content } = await renderReportPage(flowData);

    expect(getHttpDetailsNumbers(content)).toEqual(["1", "2", "3", "4", "5", "6"]);
    const { section } = getHttpDetailsSection(content, 1);
    const shownUrls = [first.url, second.url].filter((url) => section.queryByText(url) !== null);
    expect(shownUrls).toHaveLength(1);
  });

  it("does not show the note about a redirect response for a request with an empty body", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData(null));

    const { section } = getHttpDetailsSection(content, 1);
    expect(section.queryByText("The body of a redirect response is not captured.")).toBeNull();
  });
});

describe("Session Result", () => {
  function makeResponseXmlWithStatusCodes(...statusCodes: string[]): string {
    const statusCodeXml = statusCodes.reduceRight(
      (inner, value) => `<samlp:StatusCode Value="${value}">${inner}</samlp:StatusCode>`,
      "",
    );
    return samlFailureResponseXmlRaw
      .trim()
      .replace(
        /<samlp:Status>[\s\S]*<\/samlp:Status>/,
        `<samlp:Status>${statusCodeXml}</samlp:Status>`,
      );
  }

  const status = (name: string) => `urn:oasis:names:tc:SAML:2.0:status:${name}`;

  it("shows the status code after its last colon with a description", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData(null));

    const sessionResult = getSessionResult(content);
    expect(sessionResult.status).toBe("Success");
    expect(sessionResult.description).not.toBe("");
  });

  it("joins the first and second level status codes and their descriptions in that order", async () => {
    const responderOnly = makeResponseXmlWithStatusCodes(status("Responder"));
    const { content: responderContent } = await renderReportPage(
      await buildSampleFlowData("failure", responderOnly),
    );
    const responderDescription = getSessionResult(responderContent).description;
    expect(responderDescription).not.toBe("");
    cleanup();

    const responseXml = makeResponseXmlWithStatusCodes(status("Responder"), status("AuthnFailed"));
    const { content } = await renderReportPage(await buildSampleFlowData("failure", responseXml));

    const sessionResult = getSessionResult(content);
    expect(sessionResult.status).toBe("Responder:AuthnFailed");
    expect(sessionResult.description.startsWith(responderDescription)).toBe(true);
    // The description of AuthnFailed in SAML Core 2.0, section 3.2.2.2
    expect(
      sessionResult.description.endsWith(
        "The responding provider was unable to successfully authenticate the principal.",
      ),
    ).toBe(true);
  });

  it("shows no description for a status code that SAML Core does not define", async () => {
    const responseXml = makeResponseXmlWithStatusCodes("urn:example:status:Custom");
    const { content } = await renderReportPage(await buildSampleFlowData("failure", responseXml));

    expect(getSessionResult(content)).toEqual({ status: "Custom", description: "" });
  });

  it("shows no description for a status code named like a property every object inherits", async () => {
    const responderOnly = makeResponseXmlWithStatusCodes(status("Responder"));
    const { content: responderContent } = await renderReportPage(
      await buildSampleFlowData("failure", responderOnly),
    );
    const responderDescription = getSessionResult(responderContent).description;
    cleanup();

    const responseXml = makeResponseXmlWithStatusCodes(status("Responder"), status("toString"));
    const { content } = await renderReportPage(await buildSampleFlowData("failure", responseXml));

    const sessionResult = getSessionResult(content);
    expect(sessionResult.status).toBe("Responder:toString");
    expect(sessionResult.description.trim()).toBe(responderDescription);
    cleanup();

    const topLevelXml = makeResponseXmlWithStatusCodes(status("constructor"));
    const { content: topLevelContent } = await renderReportPage(
      await buildSampleFlowData("failure", topLevelXml),
    );
    expect(getSessionResult(topLevelContent)).toEqual({ status: "constructor", description: "" });
  });

  it("shows that the SAML Response was not captured for a flow without one", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData("step3"));

    expect(getSessionResult(content)).toEqual({
      status: "Unknown",
      description: "SAML Response was not captured.",
    });
  });
});

describe("Session Information", () => {
  it("shows the hosts, the SAML version, the profile, the user and the authentication method", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData(null));

    expect(getRowValue(content, "Service Provider")).toBe("sp.example.com");
    expect(getRowValue(content, "Identity Provider")).toBe("idp.example.org");
    expect(getRowValue(content, "SAML Version")).toBe("2.0");
    expect(getRowValue(content, "SAML Profile")).toBe("Web Browser SSO Profile");
    expect(getRowValue(content, "User ID")).toBe("3f7b3dcf-1674-4ecd-92c8-1544f346baf8");
    expect(getRowValue(content, "Authentication Method")).toBe(
      "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport",
    );
  });

  it("shows the ProtocolBinding of the AuthnRequest, and N/A when the AuthnRequest has none", async () => {
    const binding = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST";
    const authnRequestXml = samlAuthnRequestXmlRaw
      .trim()
      .replace('Version="2.0"', `Version="2.0" ProtocolBinding="${binding}"`);
    const { content: withBinding } = await renderReportPage(
      await buildSampleFlowData(null, undefined, authnRequestXml),
    );
    expect(getRowValue(withBinding, "Protocol Binding")).toBe(binding);
    cleanup();

    expect(samlAuthnRequestXmlRaw).not.toContain("ProtocolBinding");
    const { content: withoutBinding } = await renderReportPage(await buildSampleFlowData(null));
    expect(getRowValue(withoutBinding, "Protocol Binding")).toBe("N/A");
  });

  it("shows N/A for the SAML version and the binding in an IdP Initiated SSO", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData("idp-initiated"));

    expect(getRowValue(content, "SAML Version")).toBe("N/A");
    expect(getRowValue(content, "Protocol Binding")).toBe("N/A");
  });

  it("shows the user and the authentication method of the first assertion", async () => {
    const successResponseXml = samlSuccessResponseXmlRaw.trim();
    const assertionXml = successResponseXml.match(/<saml:Assertion[\s\S]*<\/saml:Assertion>/)![0];
    const secondAssertionXml = assertionXml
      .replace("3f7b3dcf-1674-4ecd-92c8-1544f346baf8", "second-user")
      .replace("PasswordProtectedTransport", "X509");
    const responseXml = successResponseXml.replace(
      "</samlp:Response>",
      `${secondAssertionXml}</samlp:Response>`,
    );
    const { content } = await renderReportPage(await buildSampleFlowData(null, responseXml));

    expect(getRowValue(content, "User ID")).toBe("3f7b3dcf-1674-4ecd-92c8-1544f346baf8");
    expect(getRowValue(content, "Authentication Method")).toBe(
      "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport",
    );
  });

  it("shows the authentication method of the first AuthnStatement of the assertion", async () => {
    const successResponseXml = samlSuccessResponseXmlRaw.trim();
    const authnStatementXml = successResponseXml.match(
      /<saml:AuthnStatement[\s\S]*<\/saml:AuthnStatement>/,
    )![0];
    const secondAuthnStatementXml = authnStatementXml.replace("PasswordProtectedTransport", "X509");
    const responseXml = successResponseXml.replace(
      authnStatementXml,
      authnStatementXml + secondAuthnStatementXml,
    );
    const { content } = await renderReportPage(await buildSampleFlowData(null, responseXml));

    expect(getRowValue(content, "Authentication Method")).toBe(
      "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport",
    );
  });

  it("shows N/A for what an unfinished flow has not recorded yet", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData("step3"));

    expect(getRowValue(content, "Session End Time")).toBe("N/A");
    expect(getRowValue(content, "Flow Type")).toBe("N/A");
    expect(getRowValue(content, "User ID")).toBe("N/A");
    expect(getRowValue(content, "Authentication Method")).toBe("N/A");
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

describe("SAML details", () => {
  function getSamlDetailsXml(content: Scope, heading: string): string {
    const section = content.getByRole("heading", { level: 2, name: heading }).parentElement!;
    const xmlHeading = within(section).getByRole("heading", { level: 3, name: "XML" });
    return xmlHeading.parentElement!.querySelector("code")!.textContent ?? "";
  }

  const withoutSpaceBetweenTags = (xml: string) => xml.trim().replace(/>\s*</g, "><");

  it("shows a section for each SAML message with the whole XML", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData(null));

    expect(withoutSpaceBetweenTags(getSamlDetailsXml(content, "SAML AuthnRequest"))).toBe(
      withoutSpaceBetweenTags(samlAuthnRequestXmlRaw),
    );
    expect(withoutSpaceBetweenTags(getSamlDetailsXml(content, "SAML Response"))).toBe(
      withoutSpaceBetweenTags(samlSuccessResponseXmlRaw),
    );
  });

  it("shows a SAML message when only one of its two HTTP messages was recorded", async () => {
    const { content: withoutOutgoing } = await renderReportPage(
      await buildSampleFlowData("missing-3,5"),
    );
    expect(
      withoutOutgoing.getByRole("heading", { level: 2, name: "SAML AuthnRequest" }),
    ).toBeTruthy();
    expect(withoutOutgoing.getByRole("heading", { level: 2, name: "SAML Response" })).toBeTruthy();
    cleanup();

    const { content: withoutIncoming } = await renderReportPage(
      await buildSampleFlowData("missing-2,4"),
    );
    expect(
      withoutIncoming.getByRole("heading", { level: 2, name: "SAML AuthnRequest" }),
    ).toBeTruthy();
    expect(withoutIncoming.getByRole("heading", { level: 2, name: "SAML Response" })).toBeTruthy();
  });

  it("shows no section for a SAML message neither of whose HTTP messages was recorded", async () => {
    const { content } = await renderReportPage(await buildSampleFlowData("step3"));

    expect(content.getByRole("heading", { level: 2, name: "SAML AuthnRequest" })).toBeTruthy();
    expect(content.queryByRole("heading", { level: 2, name: "SAML Response" })).toBeNull();
  });

  it("keeps elements, attributes, text, CDATA sections and comments as they are while formatting the XML", async () => {
    const statusMessageXml = "<samlp:StatusMessage>a -></samlp:StatusMessage>";
    const commentXml = "<!-- x > < y -->";
    const causeXml = "<Cause><![CDATA[a><b]]></Cause>";
    const spaceOnlyXml = "<Space> </Space>";
    const quotedGreaterThanXml = '<Quoted value="1>2"/>';
    const nonAsciiChildXml = "<Élément>€</Élément>";
    const mixedText = "foo<![CDATA[x]]>bar";
    const ideographicSpace = "\u3000";
    const responseXml = samlFailureResponseXmlRaw
      .trim()
      .replace(
        "</samlp:Status>",
        `${statusMessageXml}${commentXml}<samlp:StatusDetail>${causeXml}${spaceOnlyXml}${quotedGreaterThanXml}<Événement>${nonAsciiChildXml}</Événement><Mixed>${mixedText}<Child/></Mixed>${ideographicSpace}</samlp:StatusDetail></samlp:Status>`,
      );
    const { content } = await renderReportPage(await buildSampleFlowData("failure", responseXml));

    const xml = getSamlDetailsXml(content, "SAML Response");
    const lines = xml.split("\n").map((line) => line.trim());
    expect(lines).toContain(statusMessageXml);
    expect(lines).toContain(commentXml);
    expect(lines).toContain(causeXml);
    expect(lines).toContain(spaceOnlyXml);
    expect(lines).toContain(quotedGreaterThanXml);
    expect(lines).toContain("<Événement>");
    expect(lines).toContain(nonAsciiChildXml);
    expect(lines).toContain(mixedText);
    expect(xml).toContain(ideographicSpace);
  });

  it("indents child elements one level deeper than their parent", async () => {
    const responseXml = samlFailureResponseXmlRaw
      .trim()
      .replace(
        "</samlp:Status>",
        "<samlp:StatusDetail><Cause>c</Cause></samlp:StatusDetail></samlp:Status>",
      );
    const { content } = await renderReportPage(await buildSampleFlowData("failure", responseXml));

    const lines = getSamlDetailsXml(content, "SAML Response").split("\n");
    const indentOf = (text: string) => {
      const line = lines.find((l) => l.trim() === text)!;
      return line.length - line.trimStart().length;
    };
    const parentIndent = indentOf("<samlp:StatusDetail>");
    expect(indentOf("<Cause>c</Cause>")).toBe(parentIndent + 2);
    expect(indentOf("</samlp:StatusDetail>")).toBe(parentIndent);
    expect(indentOf("<samlp:Status>")).toBeLessThan(parentIndent);
  });

  it("formats the XML the same way whatever whitespace is between elements", async () => {
    const { content: asRecorded } = await renderReportPage(
      await buildSampleFlowData("failure", samlFailureResponseXmlRaw),
    );
    const xmlAsRecorded = getSamlDetailsXml(asRecorded, "SAML Response");
    cleanup();

    const { content: withoutSpace } = await renderReportPage(
      await buildSampleFlowData("failure", withoutSpaceBetweenTags(samlFailureResponseXmlRaw)),
    );
    expect(getSamlDetailsXml(withoutSpace, "SAML Response")).toBe(xmlAsRecorded);
  });

  it("shows the content of StatusDetail in the XML", async () => {
    const statusDetailContent = "secret-status-detail";
    const responseXml = samlFailureResponseXmlRaw
      .trim()
      .replace(
        "</samlp:Status>",
        `<samlp:StatusDetail><Cause>${statusDetailContent}</Cause></samlp:StatusDetail></samlp:Status>`,
      );
    const { content } = await renderReportPage(await buildSampleFlowData("failure", responseXml));

    expect(getSamlDetailsXml(content, "SAML Response")).toContain(statusDetailContent);
  });
});
