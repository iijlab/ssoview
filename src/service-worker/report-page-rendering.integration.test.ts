// @vitest-environment happy-dom

/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { cleanup, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  getArrowNumbers,
  getHttpDetailsNumbers,
  getRowValue,
  getSessionResult,
} from "@/test-support/report-page-screen.ts";
import {
  buildScenario,
  emitAndWaitForContinuation,
  setUpServiceWorker,
  sha1SignedResponseXml,
  tabId,
} from "@/test-support/service-worker-scenario.ts";

async function renderReportPage(sessionId: string) {
  window.history.replaceState(null, "", `/report.html?${new URLSearchParams({ sessionId })}`);
  const { App } = await import("@/report-page/app.tsx");
  render(createElement(App));
  onTestFinished(() => {
    cleanup();
    window.history.replaceState(null, "", "/");
  });
  const sidebar = within(await screen.findByRole("complementary"));
  const content = within(screen.getByRole("main"));
  return { sidebar, content };
}

it("draws a recorded Redirect/POST SAML flow on the report page opened from the side panel", async () => {
  const { events, responseBodies } = await buildScenario();
  const sw = await setUpServiceWorker({ responseBodies });
  expect(await sw.startMonitoring(tabId)).toBeUndefined();
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }
  expect(await sw.stopMonitoring(tabId)).toBeUndefined();
  await sw.waitForNotificationReads();
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toHaveLength(1);

  const { sidebar, content } = await renderReportPage(summaries[0]!.sessionId);
  expect(getRowValue(content, "Flow Type")).toBe("SP-Initiated SSO");
  expect(getArrowNumbers(sidebar)).toEqual(["1", "2", "3", "4", "5", "6"]);
  expect(sidebar.getByText("User Authentication")).toBeTruthy();
  expect(getHttpDetailsNumbers(content)).toEqual(["1", "2", "3", "4", "5", "6"]);
  const dateTimeWithOffset = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} \+05:30$/;
  expect(getRowValue(content, "Session Start Time")).toMatch(dateTimeWithOffset);
  expect(getRowValue(content, "Session End Time")).toMatch(dateTimeWithOffset);
});

it("draws a recorded flow whose SAML Response reports a failure with a StatusMessage", async () => {
  const failureResponseXml =
    '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="response-1" InResponseTo="authn-1">' +
    '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Requester">' +
    '<samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:RequestDenied"/>' +
    "</samlp:StatusCode>" +
    "<samlp:StatusMessage>Access denied</samlp:StatusMessage></samlp:Status>" +
    "</samlp:Response>";
  const { events, responseBodies } = await buildScenario({ samlResponseXml: failureResponseXml });
  const sw = await setUpServiceWorker({ responseBodies });
  expect(await sw.startMonitoring(tabId)).toBeUndefined();
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }
  expect(await sw.stopMonitoring(tabId)).toBeUndefined();
  await sw.waitForNotificationReads();
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toHaveLength(1);

  const { content } = await renderReportPage(summaries[0]!.sessionId);
  expect(getSessionResult(content).status).toBe("Requester:RequestDenied");
  expect(content.getByText(/^StatusMessage:/).textContent).toBe("StatusMessage: Access denied");
  expect(getRowValue(content, "User ID")).toBe("N/A");
});

it("draws a flow whose recording stopped before the SAML Response", async () => {
  const { events, responseBodies } = await buildScenario();
  const sw = await setUpServiceWorker({ responseBodies });
  expect(await sw.startMonitoring(tabId)).toBeUndefined();
  const authnRequestToIdp = events.findIndex(
    (event) =>
      event.request.url.startsWith("https://idp.example.com/") &&
      event.responseStatusCode === undefined,
  );
  for (const event of events.slice(0, authnRequestToIdp + 1)) {
    await emitAndWaitForContinuation(sw.fake, event);
  }
  expect(await sw.stopMonitoring(tabId)).toBeUndefined();
  await sw.waitForNotificationReads();
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toHaveLength(1);

  const { sidebar, content } = await renderReportPage(summaries[0]!.sessionId);
  expect(getArrowNumbers(sidebar)).toEqual(["1", "2", "3"]);
  expect(sidebar.getByText("SAML AuthnRequest")).toBeTruthy();
  expect(sidebar.queryByText("SAML Response")).toBeNull();
  expect(sidebar.getByText("User Authentication")).toBeTruthy();
  expect(getSessionResult(content)).toEqual({
    status: "Unknown",
    description: "SAML Response was not captured.",
  });
  expect(getRowValue(content, "Session End Time")).toBe("N/A");
  expect(getHttpDetailsNumbers(content)).toEqual(["1", "2", "3"]);
});

it("draws the warning about a SAML Response signed with SHA-1", async () => {
  const { events, responseBodies } = await buildScenario({
    samlResponseXml: sha1SignedResponseXml,
  });
  const sw = await setUpServiceWorker({ responseBodies });
  expect(await sw.startMonitoring(tabId)).toBeUndefined();
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }
  expect(await sw.stopMonitoring(tabId)).toBeUndefined();
  await sw.waitForNotificationReads();
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toHaveLength(1);

  const { content } = await renderReportPage(summaries[0]!.sessionId);
  const warnings = within(
    content.getByRole("heading", { level: 3, name: "Warnings" }).parentElement!,
  );
  expect(warnings.getByRole("heading", { level: 4 }).textContent).toBe("Weak signature algorithm");
  expect(
    warnings.getByText(
      "A signature in the SAML messages uses SHA-1, which is no longer considered secure.",
    ),
  ).toBeTruthy();
});

it("draws a warning when Chrome ends a recording before the SAML Response", async () => {
  const { events, responseBodies } = await buildScenario();
  const sw = await setUpServiceWorker({ responseBodies });
  expect(await sw.startMonitoring(tabId)).toBeUndefined();

  for (const event of events.slice(0, 3)) {
    await emitAndWaitForContinuation(sw.fake, event);
  }
  sw.fake.detachWithTabOpen(tabId);
  await vi.waitFor(() => expect(sw.terminations).toHaveLength(1), { interval: 1 });
  await sw.waitForNotificationReads();

  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toHaveLength(1);

  const { content } = await renderReportPage(summaries[0]!.sessionId);
  expect(content.getByRole("heading", { level: 4, name: "Recording ended early" })).toBeTruthy();
});
