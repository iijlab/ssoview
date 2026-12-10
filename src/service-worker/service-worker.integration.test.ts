/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { Base64 } from "js-base64";
import { expect, it, vi } from "vitest";
import type { installFakeChrome } from "@/test-support/fake-chrome.ts";
import {
  authnRequestXml,
  buildScenario,
  emitAndWaitForContinuation,
  makeAuthnRequestXml,
  makeResponseXml,
  requestEvent,
  responseXml,
  setUpServiceWorker,
  sha1SignedResponseXml,
  tabId,
} from "@/test-support/service-worker-scenario.ts";

// Synthetic SP-initiated flow: Redirect AuthnRequest, then POST Response.
const spInitiatedSamlLogTypes = [
  "UnauthenticatedResourceRequest",
  "IncomingSamlAuthnRequest",
  "OutgoingSamlAuthnRequest",
  "IncomingSamlResponse",
  "OutgoingSamlResponse",
  "AuthenticatedResourceResponse",
];
// The IdP rejects the authentication and posts a failure Response back to the SP.
const failureResponseXml =
  '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="response-1" InResponseTo="authn-1">' +
  '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Responder">' +
  '<samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:AuthnFailed"/>' +
  "</samlp:StatusCode>" +
  "<samlp:StatusMessage>Authentication failed</samlp:StatusMessage></samlp:Status>" +
  "</samlp:Response>";

// Waits until the tracing controls started so far have finished. A start or stop request would
// wait as well, but it would also change the state the test checks.
async function waitForTracingControls() {
  const { runTracingControl } = await import("@/service-worker/tracing-control-serializer.ts");
  await runTracingControl(async () => {});
}

it("records a Redirect/POST SAML flow that the side panel and the report page read", async () => {
  const { events, responseBodies, postBody, loginHtml, resourceHtml } = await buildScenario();
  const sw = await setUpServiceWorker({ responseBodies });
  expect(await sw.getSessionSummaries(tabId)).toEqual([]);

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "REC" },
    expect.any(Function),
  );

  for (const [index, event] of events.entries()) {
    await emitAndWaitForContinuation(sw.fake, event);
    await sw.waitForNotificationReads();
    expect(sw.updates).toHaveLength(index);
  }

  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toEqual([
    expect.objectContaining({
      protocol: "saml",
      imported: false,
      capturing: true,
      sp: "sp.example.com",
      idp: "idp.example.com",
      status: "succeeded",
      warning: [],
    }),
  ]);
  const sessionId = summaries[0]!.sessionId;
  expect(
    sw.updates.map((update) => ({ tabId: update.tabId, sessionId: update.sessionId })),
  ).toEqual(Array.from({ length: 5 }, () => ({ tabId, sessionId })));
  for (const [index, update] of sw.updates.entries()) {
    expect(update.summaries).toEqual([
      expect.objectContaining({
        sessionId,
        capturing: true,
        sp: "sp.example.com",
        status: index === 4 ? "succeeded" : "in_progress",
      }),
    ]);
  }

  // Report page: opened with the session ID from the side panel.
  const sessionData = await sw.getSessionData(sessionId);
  if (sessionData instanceof Error) throw sessionData;
  expect(sessionData.ssoFlow).toEqual(
    expect.objectContaining({
      id: sessionId,
      protocol: "saml",
      sp: "sp.example.com",
      idp: "idp.example.com",
      status: "succeeded",
    }),
  );
  expect(sessionData.authnRequestXml).toBe(authnRequestXml);
  expect(sessionData.responseXml).toBe(responseXml);
  expect(Object.keys(sessionData.httpMessageRecord).toSorted()).toEqual([
    "AuthenticatedResourceResponse",
    "IncomingSamlAuthnRequest",
    "IncomingSamlResponse",
    "OutgoingSamlAuthnRequest",
    "OutgoingSamlResponse",
    "UnauthenticatedResourceRequest",
  ]);
  const messages = Object.values(sessionData.httpMessageRecord);
  for (const [index, message] of messages.entries()) {
    expect(message).toMatchObject({
      tabId,
      fetchRequestId: events[index]!.requestId,
      url: events[index]!.request.url,
    });
    if (message.type === "Response") {
      expect(message.httpTransactionId).toBe(messages[index - 1]!.httpTransactionId);
    }
  }
  expect(messages.map((message) => message.body)).toEqual([
    "",
    undefined,
    "",
    loginHtml,
    postBody,
    resourceHtml,
  ]);
  const flowData = await sw.loadFlowData(sessionId);
  if (flowData instanceof Error) throw flowData;
  if (flowData.tracingSession.imported) throw new Error("Unexpected imported tracing session");
  expect(flowData.tracingSession.endedAt).toBeUndefined();
  expect(flowData.samlLogs.map((log) => log.type)).toEqual(spInitiatedSamlLogTypes);
  expect(flowData.samlLogs.map((log) => log.httpMessageId)).toEqual(
    flowData.httpMessages.map((message) => message.id),
  );
  for (const message of messages) {
    expect(message.tracingSessionId).toBe(flowData.tracingSession.id);
  }

  // The badge stays REC while recording.
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenCalledExactlyOnceWith(
    { text: "REC" },
    expect.any(Function),
  );

  const stopError = await sw.stopMonitoring(tabId);
  expect(stopError).toBeUndefined();
  expect(sw.fake.chrome.debugger.detach).toHaveBeenCalledExactlyOnceWith({ tabId });
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "" },
    expect.any(Function),
  );
  expect(await sw.getSessionSummaries(tabId)).toEqual([{ ...summaries[0], capturing: false }]);
  const stoppedFlowData = await sw.loadFlowData(sessionId);
  if (stoppedFlowData instanceof Error) throw stoppedFlowData;
  expect(stoppedFlowData.tracingSession).toEqual({
    ...flowData.tracingSession,
    endedAt: expect.any(String),
  });
  expect(sw.terminated).not.toHaveBeenCalled();
});

it("continues non-SAML traffic without creating an SSO flow or keeping HTTP records", async () => {
  // Synthetic non-SAML traffic: a page, a form POST redirected without SAML, and its target.
  const page = requestEvent("page", "https://app.example.com/search");
  const form = requestEvent("form", "https://app.example.com/search", "q=sso");
  const result = requestEvent("result", "https://app.example.com/results?q=sso");
  const html = { name: "Content-Type", value: "text/html" };
  const exchanges: [Protocol.Fetch.RequestPausedEvent, Protocol.Fetch.RequestPausedEvent][] = [
    [page, { ...page, responseStatusCode: 200, responseHeaders: [html] }],
    [
      form,
      {
        ...form,
        responseStatusCode: 302,
        responseHeaders: [{ name: "Location", value: result.request.url }],
      },
    ],
    [result, { ...result, responseStatusCode: 200, responseHeaders: [html] }],
  ];
  const sw = await setUpServiceWorker({
    responseBodies: new Map([
      ["page", { body: "<html>Search</html>", base64Encoded: false }],
      ["result", { body: "<html>Results</html>", base64Encoded: false }],
    ]),
  });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  const getSortedKeys = async () => (await sw.fake.chrome.storage.session.getKeys()).toSorted();
  const keysAfterStart = await getSortedKeys();

  // No screen reads the HTTP records of non-SAML traffic, so check on storage that they are
  // removed and do not pile up during a long capture.
  for (const [request, response] of exchanges) {
    await emitAndWaitForContinuation(sw.fake, request);
    const keysAfterRequest = await getSortedKeys();
    expect(keysAfterRequest).toHaveLength(keysAfterStart.length + 1);
    expect(keysAfterRequest).toEqual(expect.arrayContaining(keysAfterStart));
    await emitAndWaitForContinuation(sw.fake, response);
    // Removal may finish after the response is continued.
    await vi.waitFor(async () => expect(await getSortedKeys()).toEqual(keysAfterStart), {
      interval: 1,
    });
  }

  expect(await sw.getSessionSummaries(tabId)).toEqual([]);
  await sw.waitForNotificationReads();
  expect(sw.updates).toEqual([]);
  expect(sw.terminated).not.toHaveBeenCalled();

  expect(await sw.stopMonitoring(tabId)).toBeUndefined();
  expect(sw.fake.chrome.debugger.detach).toHaveBeenCalledExactlyOnceWith({ tabId });
});

it("reads a flow whose SAML Response reports a failure with a StatusMessage as failed without warnings", async () => {
  const { events, responseBodies } = await buildScenario({ samlResponseXml: failureResponseXml });
  const sw = await setUpServiceWorker({ responseBodies });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  // Run every step: the last one must not turn the failure into a success.
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }

  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toEqual([
    expect.objectContaining({
      sp: "sp.example.com",
      idp: "idp.example.com",
      status: "failed",
      warning: [],
    }),
  ]);
  const sessionData = await sw.getSessionData(summaries[0]!.sessionId);
  if (sessionData instanceof Error) throw sessionData;
  expect(sessionData.ssoFlow.status).toBe("failed");
  expect(Object.keys(sessionData.httpMessageRecord).toSorted()).toEqual([
    "AuthenticatedResourceResponse",
    "IncomingSamlAuthnRequest",
    "IncomingSamlResponse",
    "OutgoingSamlAuthnRequest",
    "OutgoingSamlResponse",
    "UnauthenticatedResourceRequest",
  ]);
  expect(sessionData.responseXml).toBe(failureResponseXml);
  expect(sessionData.ssoFlow.warning).toEqual([]);
});

it("records a flow whose SAML Response carries only an encrypted assertion without warnings", async () => {
  // The IdP encrypts the assertion; SSOView keeps the Response as is and does not decrypt it.
  const encryptedResponseXml =
    '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"' +
    ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"' +
    ' xmlns:xenc="http://www.w3.org/2001/04/xmlenc#" ID="response-1" InResponseTo="authn-1">' +
    '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>' +
    "<saml:EncryptedAssertion><xenc:EncryptedData><xenc:CipherData>" +
    "<xenc:CipherValue>c3ludGhldGljLWNpcGhlcnRleHQ=</xenc:CipherValue>" +
    "</xenc:CipherData></xenc:EncryptedData></saml:EncryptedAssertion>" +
    "</samlp:Response>";
  const { events, responseBodies } = await buildScenario({ samlResponseXml: encryptedResponseXml });
  const sw = await setUpServiceWorker({ responseBodies });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }

  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toEqual([
    expect.objectContaining({
      sp: "sp.example.com",
      idp: "idp.example.com",
      status: "succeeded",
      warning: [],
    }),
  ]);
  const sessionData = await sw.getSessionData(summaries[0]!.sessionId);
  if (sessionData instanceof Error) throw sessionData;
  expect(sessionData.responseXml).toBe(encryptedResponseXml);
  expect(sessionData.ssoFlow.warning).toEqual([]);
});

it("warns the side panel and the report page about a SAML Response signed with SHA-1", async () => {
  const { events, responseBodies } = await buildScenario({
    samlResponseXml: sha1SignedResponseXml,
  });
  const sw = await setUpServiceWorker({ responseBodies });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }

  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toEqual([
    expect.objectContaining({ status: "succeeded", warning: ["Weak signature algorithm"] }),
  ]);
  const sessionData = await sw.getSessionData(summaries[0]!.sessionId);
  if (sessionData instanceof Error) throw sessionData;
  expect(sessionData.ssoFlow.warning).toEqual(["Weak signature algorithm"]);
});

it("continues every request when getting a response body fails", async () => {
  const { events, responseBodies } = await buildScenario();
  // Chrome fails Fetch.getResponseBody for the IdP's login page.
  responseBodies.delete("login");
  const sw = await setUpServiceWorker({ responseBodies });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  // Run the steps after the failure as well: they must keep being continued.
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }

  // What the record should look like after a failure is not defined yet, so the record is not
  // checked here.
  expect(sw.takeWarnings().map(([message]) => message)).toEqual(["Failed to get response body:"]);
});

it("continues every request when saving to storage fails", async () => {
  const { events, responseBodies } = await buildScenario();
  const sw = await setUpServiceWorker({ responseBodies });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  const quotaError = new Error("Quota exceeded");
  for (const event of events) {
    if (event.requestId === "assertion" && event.responseStatusCode === undefined) {
      // The write that saves the SP's ACS request fails, e.g. because storage is full.
      sw.fake.chrome.storage.session.set.mockRejectedValueOnce(quotaError);
    }
    await emitAndWaitForContinuation(sw.fake, event);
  }

  // What the record should look like after a failure is not defined yet, so the record is not
  // checked here.
  const warnings = sw.takeWarnings();
  expect(warnings.map(([message]) => message)).toEqual([
    "Failed to process HTTP request:",
    "No paired request stored, skipping the HTTP response:",
  ]);
  const processError: unknown = warnings[0]![1];
  expect(processError).toBeInstanceOf(Error);
  expect((processError as Error).cause).toBe(quotaError);
});

it.each([
  {
    binding: "a Redirect Binding SAMLRequest",
    scenario: { samlRequestXml: '<samlp:AuthnRequest ID="authn-1"><!-- x' },
    // The SP's redirect response and the request to the IdP carry the SAMLRequest.
    warnings: ["Failed to process HTTP response:", "Failed to process HTTP request:"],
  },
  {
    binding: "a POST Binding SAMLResponse",
    scenario: { samlResponseXml: '<samlp:Response ID="response-1" InResponseTo="authn-1' },
    // The IdP's login page, the POST to the SP's ACS and its response carry the SAMLResponse.
    warnings: [
      "Failed to process HTTP response:",
      "Failed to process HTTP request:",
      "Failed to process HTTP response:",
    ],
  },
])(
  "continues every request when $binding carries XML that is not well-formed",
  async ({ scenario, warnings }) => {
    const { events, responseBodies } = await buildScenario(scenario);
    const sw = await setUpServiceWorker({ responseBodies });

    const startError = await sw.startMonitoring(tabId);
    expect(startError).toBeUndefined();
    for (const event of events) {
      await emitAndWaitForContinuation(sw.fake, event);
    }

    // What the record should look like after a failure is not defined yet, so the record is not
    // checked here.
    const logged = sw.takeWarnings();
    expect(logged.map(([message]) => message)).toEqual(warnings);
    for (const [, processError] of logged) {
      expect(processError).toBeInstanceOf(Error);
      expect((processError as Error).message).toBe("Failed to parse XML");
    }
  },
);

it.each([
  {
    stage: "attaching the debugger",
    failNextConnectionStep: (fake: ReturnType<typeof installFakeChrome>) => {
      fake.chrome.debugger.attach.mockRejectedValueOnce(new Error("Cannot access a chrome:// URL"));
    },
  },
  {
    stage: "enabling Fetch",
    failNextConnectionStep: (fake: ReturnType<typeof installFakeChrome>) => {
      // Fetch.enable is the first command after attaching.
      fake.chrome.debugger.sendCommand.mockRejectedValueOnce(new Error("Fetch.enable failed"));
    },
  },
])(
  "returns an error and leaves no recording behind when $stage fails",
  async ({ failNextConnectionStep }) => {
    const { events, responseBodies } = await buildScenario();
    const sw = await setUpServiceWorker({ responseBodies });

    failNextConnectionStep(sw.fake);
    const startError = await sw.startMonitoring(tabId);
    expect(startError).toBeInstanceOf(Error);
    // Chrome shows a banner while the debugger is attached. When Fetch.enable fails, the
    // debugger is already attached and has to be detached again.
    expect(await sw.fake.chrome.debugger.getTargets()).toEqual([]);
    expect(sw.fake.chrome.action.setBadgeText).not.toHaveBeenCalled();
    expect(await sw.getSessionSummaries(tabId)).toEqual([]);
    await sw.waitForNotificationReads();
    expect(sw.updates).toEqual([]);
    expect(sw.terminated).not.toHaveBeenCalled();

    // The user can start recording again. Missing stop events would not show here: a tab counts
    // as traced only after DebuggingStarted, which is written once attaching and Fetch.enable
    // succeed. The controller unit tests check the stop events.
    const restartError = await sw.startMonitoring(tabId);
    expect(restartError).toBeUndefined();
    for (const event of events) {
      await emitAndWaitForContinuation(sw.fake, event);
    }
    expect(await sw.getSessionSummaries(tabId)).toEqual([
      expect.objectContaining({ capturing: true, status: "succeeded" }),
    ]);
  },
);

it.each([
  {
    trigger: "the user detaches the debugger from the banner",
    detach: (fake: ReturnType<typeof installFakeChrome>) => fake.cancelDebugger(),
    sidePanelOpen: true,
  },
  {
    trigger: "the user closes the tab",
    detach: (fake: ReturnType<typeof installFakeChrome>) => fake.closeTab(tabId),
    // The side panel closes with the tab.
    sidePanelOpen: false,
  },
])("ends the capture when $trigger", async ({ detach, sidePanelOpen }) => {
  const { events, responseBodies } = await buildScenario();
  const sw = await setUpServiceWorker({ responseBodies });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }

  detach(sw.fake);
  await waitForTracingControls();
  await sw.waitForNotificationReads();

  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "" },
    expect.any(Function),
  );
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toEqual([expect.objectContaining({ capturing: false, status: "succeeded" })]);
  const flowData = await sw.loadFlowData(summaries[0]!.sessionId);
  if (flowData instanceof Error) throw flowData;
  if (flowData.tracingSession.imported) throw new Error("Unexpected imported tracing session");
  expect(flowData.tracingSession.endedAt).toEqual(expect.any(String));
  if (sidePanelOpen) {
    // The side panel reads the ended capture when it is notified.
    expect(sw.terminations).toEqual([{ tabId, summaries }]);
  } else {
    // sidePanel.onClosed fires before onDetach, so closing the side panel records the stop
    // first. The onDetach that follows finds the tab tracing stopped and sends no notice to the
    // closed side panel.
    expect(sw.terminated).not.toHaveBeenCalled();
  }
});

async function closeSidePanelAndExpectStopped(
  sw: Awaited<ReturnType<typeof setUpServiceWorker>>,
  sessionId: string,
) {
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "REC" },
    expect.any(Function),
  );
  sw.fake.closeSidePanel(tabId);

  // The close listener returns before the asynchronous stop finishes.
  await vi.waitFor(
    async () => {
      expect(await sw.fake.chrome.debugger.getTargets()).toEqual([]);
      expect(await sw.getSessionSummaries(tabId)).toEqual([
        expect.objectContaining({ sessionId, capturing: false, warning: [] }),
      ]);
      const flowData = await sw.loadFlowData(sessionId);
      if (flowData instanceof Error) throw flowData;
      expect(flowData.tracingSession).toMatchObject({ endedAt: expect.any(String) });
    },
    { interval: 1 },
  );
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "" },
    expect.any(Function),
  );
}

it("stops recording when the user closes only the side panel", async () => {
  const { events } = await buildScenario();
  const sw = await setUpServiceWorker();
  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  // The redirect creates a flow that both screens can read.
  for (const event of events.slice(0, 2)) {
    await emitAndWaitForContinuation(sw.fake, event);
  }
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toEqual([expect.objectContaining({ capturing: true })]);

  await closeSidePanelAndExpectStopped(sw, summaries[0]!.sessionId);
});

it("records a flow after a restart in a new tracing session apart from the stopped one", async () => {
  const { events, responseBodies } = await buildScenario();
  const sw = await setUpServiceWorker({ responseBodies });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }
  const stopError = await sw.stopMonitoring(tabId);
  expect(stopError).toBeUndefined();
  const stoppedSummaries = await sw.getSessionSummaries(tabId);
  if (stoppedSummaries instanceof Error) throw stoppedSummaries;
  expect(stoppedSummaries).toEqual([expect.objectContaining({ capturing: false })]);
  const stoppedSummary = stoppedSummaries[0]!;

  // Run the same flow again with the same request IDs and the same AuthnRequest ID, so that
  // matching them without the tracing session would mix the two flows. A repeated AuthnRequest ID
  // does not happen in practice. In Chrome, no request ID repeated across four attachments,
  // counting the first.
  const restartError = await sw.startMonitoring(tabId);
  expect(restartError).toBeUndefined();
  for (const event of events) {
    await emitAndWaitForContinuation(sw.fake, event);
  }

  // Side panel: the stopped flow is left as it was, and only the new flow is being captured.
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toHaveLength(2);
  expect(summaries).toContainEqual(stoppedSummary);
  const restartedSummary = summaries.find(
    (summary) => summary.sessionId !== stoppedSummary.sessionId,
  );
  expect(restartedSummary).toEqual(
    expect.objectContaining({ capturing: true, status: "succeeded" }),
  );

  // Report page: each flow has its own steps and messages in its own tracing session.
  const stoppedFlowData = await sw.loadFlowData(stoppedSummary.sessionId);
  if (stoppedFlowData instanceof Error) throw stoppedFlowData;
  const restartedFlowData = await sw.loadFlowData(restartedSummary!.sessionId);
  if (restartedFlowData instanceof Error) throw restartedFlowData;
  if (stoppedFlowData.tracingSession.imported || restartedFlowData.tracingSession.imported) {
    throw new Error("Unexpected imported tracing session");
  }
  expect(restartedFlowData.tracingSession.id).not.toBe(stoppedFlowData.tracingSession.id);
  expect(stoppedFlowData.tracingSession.endedAt).toEqual(expect.any(String));
  expect(restartedFlowData.tracingSession.endedAt).toBeUndefined();
  for (const flowData of [stoppedFlowData, restartedFlowData]) {
    expect(flowData.samlLogs.map((log) => log.type)).toEqual(spInitiatedSamlLogTypes);
    expect(flowData.httpMessages).toHaveLength(6);
    for (const message of flowData.httpMessages) {
      expect(message.tracingSessionId).toBe(flowData.tracingSession.id);
    }
  }
  await sw.waitForNotificationReads();
  expect(sw.terminated).not.toHaveBeenCalled();
});

it("keeps two flows distinct in one ongoing tracing session", async () => {
  const first = await buildScenario();
  const second = await buildScenario({
    samlRequestXml: makeAuthnRequestXml("authn-2"),
    samlResponseXml: makeResponseXml("authn-2", "response-2"),
    requestIdSuffix: "-2",
  });
  const sw = await setUpServiceWorker();
  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();

  async function record(scenario: typeof first) {
    const offset = sw.updates.length;
    for (const [requestId, body] of scenario.responseBodies) {
      sw.fake.responseBodies.set(requestId, body);
    }
    for (const event of scenario.events) {
      await emitAndWaitForContinuation(sw.fake, event);
      await sw.waitForNotificationReads();
    }
    const updates = sw.updates.slice(offset);
    expect(updates).toHaveLength(5);
    const summaries = updates.at(-1)!.summaries;
    if (summaries instanceof Error) throw summaries;
    return { updates, sessionIds: summaries.map((summary) => summary.sessionId) };
  }

  const firstRead = await record(first);
  expect(firstRead.sessionIds).toHaveLength(1);
  const firstId = firstRead.sessionIds[0]!;
  const secondRead = await record(second);
  expect(secondRead.sessionIds).toHaveLength(2);
  expect(secondRead.sessionIds).toContain(firstId);
  const secondId = secondRead.sessionIds.find((id) => id !== firstId);
  expect(secondId).toBeDefined();

  const tracingSessionIds: string[] = [];
  for (const { sessionId, authnId, scenario, read } of [
    { sessionId: firstId, authnId: "authn-1", scenario: first, read: firstRead },
    { sessionId: secondId!, authnId: "authn-2", scenario: second, read: secondRead },
  ]) {
    const expectedIds = read.sessionIds.toSorted();
    for (const update of read.updates) {
      expect(update).toMatchObject({ tabId, sessionId });
      if (update.summaries instanceof Error) throw update.summaries;
      expect(update.summaries.map((summary) => summary.sessionId).toSorted()).toEqual(expectedIds);
    }
    const flowData = await sw.loadFlowData(sessionId);
    if (flowData instanceof Error) throw flowData;
    const { ssoTrace, tracingSession, samlLogs, httpMessages } = flowData;
    expect(ssoTrace).toMatchObject({ id: sessionId, correlationKey: authnId });
    if (tracingSession.imported) throw new Error("Unexpected imported tracing session");
    expect(tracingSession.endedAt).toBeUndefined();
    tracingSessionIds.push(tracingSession.id);
    expect(httpMessages.map((message) => message.fetchRequestId)).toEqual(
      scenario.events.map((event) => event.requestId),
    );
    expect(samlLogs.map((log) => log.type)).toEqual(spInitiatedSamlLogTypes);
    for (const [index, log] of samlLogs.entries()) {
      expect(log).toMatchObject({ ssoTraceId: sessionId, httpMessageId: httpMessages[index]!.id });
      expect(httpMessages[index]!.tracingSessionId).toBe(tracingSession.id);
    }
  }
  expect(tracingSessionIds[1]).toBe(tracingSessionIds[0]);
  const stopError = await sw.stopMonitoring(tabId);
  expect(stopError).toBeUndefined();
});

async function buildScenarioWithIdpLoginPage() {
  const { events, responseBodies } = await buildScenario();
  const [resource, resourceResponse, login, loginResponse, assertion, assertionResponse] = events;
  const credentials = requestEvent(
    "credentials",
    "https://idp.example.com/login-actions",
    "username=user&password=pass",
  );
  const loginPageHtml =
    '<form method="post" action="/login-actions"><input name="username"></form>';
  responseBodies.set(credentials.requestId, responseBodies.get(login!.requestId)!);
  responseBodies.set(login!.requestId, { body: loginPageHtml, base64Encoded: false });

  return {
    events: [
      resource!,
      resourceResponse!,
      login!,
      loginResponse!,
      credentials,
      { ...loginResponse!, requestId: credentials.requestId, request: credentials.request },
      assertion!,
      assertionResponse!,
    ],
    responseBodies,
    loginPageHtml,
  };
}

it("keeps a login page paired with its AuthnRequest through export, import and delete", async () => {
  const {
    events: loginPageEvents,
    responseBodies,
    loginPageHtml,
  } = await buildScenarioWithIdpLoginPage();

  const sw = await setUpServiceWorker({ responseBodies });
  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  for (const event of loginPageEvents) {
    await emitAndWaitForContinuation(sw.fake, event);
    await sw.waitForNotificationReads();
  }
  const stopError = await sw.stopMonitoring(tabId);
  expect(stopError).toBeUndefined();

  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toHaveLength(1);
  const recordedId = summaries[0]!.sessionId;

  async function expectPairedFlow(ssoTraceId: string) {
    const flowData = await sw.loadFlowData(ssoTraceId);
    if (flowData instanceof Error) throw flowData;
    expect(flowData.samlLogs.map((log) => log.type)).toEqual(spInitiatedSamlLogTypes);
    expect(flowData.httpMessages.map((message) => [message.type, message.url])).toEqual(
      loginPageEvents.map((event) => [
        event.responseStatusCode === undefined ? "Request" : "Response",
        event.request.url,
      ]),
    );
    expect(flowData.httpMessages[3]!.body).toBe(loginPageHtml);
    for (let index = 0; index < flowData.httpMessages.length; index += 2) {
      const [request, response] = flowData.httpMessages.slice(index, index + 2);
      expect(response!.httpTransactionId).toBe(request!.httpTransactionId);
    }
    for (const message of flowData.httpMessages) {
      expect(message.tracingSessionId).toBe(flowData.tracingSession.id);
    }
    return flowData;
  }

  const recorded = await expectPairedFlow(recordedId);

  const { exportSsoFlow } = await import("@/application/export-sso-flow.ts");
  const { importHttpArchive } = await import("@/application/import-http-archive.ts");
  const { deleteSsoFlow } = await import("@/application/delete-sso-flow.ts");
  const httpArchiveJson = await exportSsoFlow(recordedId);
  if (httpArchiveJson instanceof Error) throw httpArchiveJson;
  const importedIds = await importHttpArchive(httpArchiveJson);
  if (importedIds instanceof Error) throw importedIds;
  expect(importedIds).toHaveLength(1);
  const imported = await expectPairedFlow(importedIds[0]!);
  for (const [index, message] of imported.httpMessages.entries()) {
    expect(message.httpTransactionId).not.toBe(recorded.httpMessages[index]!.httpTransactionId);
  }

  const deleteError = await deleteSsoFlow(importedIds[0]!);
  expect(deleteError).toBeUndefined();
  expect(await sw.loadFlowData(importedIds[0]!)).toBeInstanceOf(Error);
  const { tracingLifecycleEvents: recordedTracingLifecycleEvents, ...recordedRecords } = recorded;
  const { tracingLifecycleEvents: remainingTracingLifecycleEvents, ...remainingRecords } =
    await expectPairedFlow(recordedId);
  expect(remainingRecords).toEqual(recordedRecords);
  expect(remainingTracingLifecycleEvents).toEqual(
    expect.arrayContaining(recordedTracingLifecycleEvents),
  );
});

it.each(["sequentially", "concurrently"] as const)(
  "deletes a shared HTTP transaction once both flows are deleted %s",
  async (deletion) => {
    async function encodeSamlRequest(xml: string) {
      const compressed = new Blob([xml]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      return Base64.fromUint8Array(new Uint8Array(await new Response(compressed).arrayBuffer()));
    }
    const proxyUrl = `https://proxy.example.com/sso?${new URLSearchParams({
      SAMLRequest: await encodeSamlRequest(makeAuthnRequestXml("authn-a")),
    })}`;
    const upstreamUrl = `https://idp.example.com/sso?${new URLSearchParams({
      SAMLRequest: await encodeSamlRequest(makeAuthnRequestXml("authn-b")),
    })}`;
    const proxyRequest = requestEvent("proxy", proxyUrl);
    const proxyResponse = {
      ...proxyRequest,
      responseStatusCode: 302,
      responseHeaders: [{ name: "Location", value: upstreamUrl }],
    };

    const sw = await setUpServiceWorker();
    const startError = await sw.startMonitoring(tabId);
    expect(startError).toBeUndefined();
    for (const event of [proxyRequest, proxyResponse]) {
      await emitAndWaitForContinuation(sw.fake, event);
      await sw.waitForNotificationReads();
    }
    const stopError = await sw.stopMonitoring(tabId);
    expect(stopError).toBeUndefined();

    const summaries = await sw.getSessionSummaries(tabId);
    if (summaries instanceof Error) throw summaries;
    expect(summaries).toHaveLength(2);
    const isHttpMessageKey = (key: string) => key.includes('"kind":"http"');
    expect((await sw.fake.chrome.storage.session.getKeys()).filter(isHttpMessageKey)).toHaveLength(
      2,
    );

    const { deleteSsoFlow } = await import("@/application/delete-sso-flow.ts");
    const [firstFlow, secondFlow] = summaries;
    if (deletion === "sequentially") {
      expect(await deleteSsoFlow(firstFlow!.sessionId)).toBeUndefined();
      const remaining = await sw.loadFlowData(secondFlow!.sessionId);
      if (remaining instanceof Error) throw remaining;
      expect(remaining.httpMessages.map((message) => message.type)).toEqual([
        "Request",
        "Response",
      ]);
      expect(await deleteSsoFlow(secondFlow!.sessionId)).toBeUndefined();
    } else {
      const deleteErrors = await Promise.all(
        summaries.map((summary) => deleteSsoFlow(summary.sessionId)),
      );
      expect(deleteErrors).toEqual([undefined, undefined]);
    }
    expect((await sw.fake.chrome.storage.session.getKeys()).filter(isHttpMessageKey)).toEqual([]);
  },
);

it("publishes a flow update to the side panel after starting through RPC", async () => {
  const sw = await setUpServiceWorker();
  expect(await sw.startMonitoring(tabId)).toBeUndefined();
  await emitSamlAuthnRequest(sw);
  await sw.waitForNotificationReads();

  const summaries = await sw.getSessionSummaries(tabId);
  expect(summaries).toEqual([expect.objectContaining({ capturing: true, status: "in_progress" })]);
  expect(sw.updates).toEqual([{ tabId, sessionId: expect.any(String), summaries }]);
  expect(await sw.stopMonitoring(tabId)).toBeUndefined();
});

async function getAttachedTabIds(fake: ReturnType<typeof installFakeChrome>) {
  return (await fake.chrome.debugger.getTargets()).map((target) => target.tabId);
}

it("starts tracing once when two start requests for the same tab overlap", async () => {
  const sw = await setUpServiceWorker();

  // As when the user clicks REC twice before the first reply arrives.
  const startErrors = await Promise.all([sw.startMonitoring(tabId), sw.startMonitoring(tabId)]);

  expect(startErrors).toEqual([undefined, undefined]);
  expect(await getAttachedTabIds(sw.fake)).toEqual([tabId]);
  expect(sw.fake.chrome.debugger.attach).toHaveBeenCalledExactlyOnceWith({ tabId }, "1.3");
  const stopError = await sw.stopMonitoring(tabId);
  expect(stopError).toBeUndefined();
  expect(await getAttachedTabIds(sw.fake)).toEqual([]);
});

it("traces only the first tab when start requests for two tabs overlap", async () => {
  const otherTabId = tabId + 1;
  const sw = await setUpServiceWorker();

  const startErrors = await Promise.all([
    sw.startMonitoring(tabId),
    sw.startMonitoring(otherTabId),
  ]);

  // The start for the other tab finds the tracing in progress and attaches nothing, yet reports
  // success and shows the REC badge again. This is the current behavior. The spec does not say
  // what this start should return.
  expect(startErrors).toEqual([undefined, undefined]);
  expect(await getAttachedTabIds(sw.fake)).toEqual([tabId]);
  expect(sw.fake.chrome.action.setBadgeText.mock.calls.map(([details]) => details)).toEqual([
    { text: "REC" },
    { text: "REC" },
  ]);
  const stopError = await sw.stopMonitoring(tabId);
  expect(stopError).toBeUndefined();
  expect(await getAttachedTabIds(sw.fake)).toEqual([]);
});

it("stops tracing when the side panel closes before the start request finishes", async () => {
  const sw = await setUpServiceWorker();

  const start = sw.startMonitoring(tabId);
  sw.fake.closeSidePanel(tabId);
  expect(await start).toBeUndefined();

  const { runTracingControl } = await import("@/service-worker/tracing-control-serializer.ts");
  await runTracingControl(async () => {});
  expect(sw.fake.chrome.debugger.detach).toHaveBeenCalledExactlyOnceWith({ tabId });
  expect(await getAttachedTabIds(sw.fake)).toEqual([]);
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "" },
    expect.any(Function),
  );
});

async function emitSamlAuthnRequest(sw: Awaited<ReturnType<typeof setUpServiceWorker>>) {
  const authnRequest =
    '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="authn-1" Version="2.0"/>';
  const body = new URLSearchParams({ SAMLRequest: Base64.encode(authnRequest) }).toString();

  await emitAndWaitForContinuation(
    sw.fake,
    requestEvent("authn-request", "https://idp.example.com/sso", body),
  );
}

it("ends the capture when Chrome detaches the debugger from a tab that still exists", async () => {
  const { events, responseBodies } = await buildScenario();
  const sw = await setUpServiceWorker({ responseBodies });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  for (const event of events.slice(0, 3)) {
    await emitAndWaitForContinuation(sw.fake, event);
  }
  sw.fake.detachWithTabOpen(tabId);
  await vi.waitFor(() => expect(sw.terminations).toHaveLength(1), { interval: 1 });

  expect(sw.fake.chrome.debugger.attach).toHaveBeenCalledOnce();
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "" },
    expect.any(Function),
  );
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toEqual([
    expect.objectContaining({
      capturing: false,
      status: "in_progress",
      warning: ["Recording ended early"],
    }),
  ]);
  expect(sw.terminations).toEqual([{ tabId, summaries }]);
  const flowData = await sw.loadFlowData(summaries[0]!.sessionId);
  if (flowData instanceof Error) throw flowData;
  if (flowData.tracingSession.imported) throw new Error("Unexpected imported tracing session");
  expect(flowData.tracingSession.endedAt).toEqual(expect.any(String));
  const sessionData = await sw.getSessionData(summaries[0]!.sessionId);
  if (sessionData instanceof Error) throw sessionData;
  expect(sessionData.ssoFlow.warning).toEqual(["Recording ended early"]);
});

it("does not re-attach after a start that failed on target_closed for an open tab", async () => {
  const sw = await setUpServiceWorker();
  // Chrome detaches the debugger right after the attach, before Fetch.enable. Whether Chrome does
  // this is not verified.
  const sendCommand = sw.fake.chrome.debugger.sendCommand.getMockImplementation()!;
  sw.fake.chrome.debugger.sendCommand.mockImplementationOnce(async (target, method, params) => {
    sw.fake.detachWithTabOpen(target.tabId);
    return sendCommand(target, method, params);
  });

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeInstanceOf(Error);

  // The user clicks REC again. The debugger left by onDetach would make this start fail.
  const restartError = await sw.startMonitoring(tabId);
  expect(restartError).toBeUndefined();
  await emitSamlAuthnRequest(sw);
  expect(await sw.getSessionSummaries(tabId)).toEqual([
    expect.objectContaining({ capturing: true }),
  ]);
  const stopError = await sw.stopMonitoring(tabId);
  expect(stopError).toBeUndefined();
  expect(await getAttachedTabIds(sw.fake)).toEqual([]);
  await sw.waitForNotificationReads();
  expect(sw.terminated).not.toHaveBeenCalled();
  // The failed start cannot detach the debugger that Chrome has already detached.
  expect(sw.takeWarnings().map(([message]) => message)).toEqual(["Failed to detach from tab:"]);
});

it("stops tracing when the side panel closes right before target_closed for an open tab", async () => {
  const sw = await setUpServiceWorker();
  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();

  // Chrome detaches the debugger before the close is handled. Whether Chrome does this is not
  // verified.
  sw.fake.closeSidePanel(tabId);
  sw.fake.detachWithTabOpen(tabId);
  const { runTracingControl } = await import("@/service-worker/tracing-control-serializer.ts");
  await runTracingControl(async () => {});

  expect(await getAttachedTabIds(sw.fake)).toEqual([]);
  await sw.waitForNotificationReads();
  expect(sw.terminated).not.toHaveBeenCalled();
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "" },
    expect.any(Function),
  );
});

it("ends the capture through onDetach when Chrome detaches the debugger during a stop request", async () => {
  const sw = await setUpServiceWorker();
  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  await emitSamlAuthnRequest(sw);
  expect(await sw.getSessionSummaries(tabId)).toEqual([
    expect.objectContaining({ capturing: true }),
  ]);
  // Chrome detaches the debugger after the stop finds it attached and before it detaches.
  // Whether Chrome does this is not verified.
  const detach = sw.fake.chrome.debugger.detach.getMockImplementation()!;
  sw.fake.chrome.debugger.detach.mockImplementationOnce(async (target) => {
    sw.fake.detachWithTabOpen(target.tabId);
    return detach(target);
  });

  const stopError = await sw.stopMonitoring(tabId);

  expect(stopError).toBeInstanceOf(Error);
  expect((stopError as Error).cause).toMatchObject({
    message: "Failed to detach from debugger",
    cause: { message: `Debugger is not attached to the tab with id: ${tabId}.` },
  });
  await vi.waitFor(() => expect(sw.terminations).toHaveLength(1), { interval: 1 });
  expect(await getAttachedTabIds(sw.fake)).toEqual([]);
  expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
    { text: "" },
    expect.any(Function),
  );
  const summaries = await sw.getSessionSummaries(tabId);
  if (summaries instanceof Error) throw summaries;
  expect(summaries).toEqual([expect.objectContaining({ capturing: false })]);
  expect(sw.terminations).toEqual([{ tabId, summaries }]);
  const { loadFlowData } = await import("@/report-page/app-builders.ts");
  const flowData = await loadFlowData(summaries[0]!.sessionId);
  if (flowData instanceof Error) throw flowData;
  if (flowData.tracingSession.imported) throw new Error("Unexpected imported tracing session");
  expect(flowData.tracingSession.endedAt).toEqual(expect.any(String));

  const retriedStopError = await sw.stopMonitoring(tabId);

  expect(retriedStopError).toBeInstanceOf(Error);
  expect(await sw.getSessionSummaries(tabId)).toEqual(summaries);
  await sw.waitForNotificationReads();
  expect(sw.terminated).toHaveBeenCalledOnce();
});

it("keeps tracing when a stop request names a tab that is not traced", async () => {
  const otherTabId = tabId + 1;
  const sw = await setUpServiceWorker();
  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();

  const stopError = await sw.stopMonitoring(otherTabId);

  expect(stopError).toBeInstanceOf(Error);
  expect(await getAttachedTabIds(sw.fake)).toEqual([tabId]);
  await emitSamlAuthnRequest(sw);
  expect(await sw.getSessionSummaries(tabId)).toEqual([
    expect.objectContaining({ capturing: true }),
  ]);
  const tracedTabStopError = await sw.stopMonitoring(tabId);
  expect(tracedTabStopError).toBeUndefined();
  expect(await getAttachedTabIds(sw.fake)).toEqual([]);
});

it("keeps tracing when a stop request names a tab traced only in an earlier tracing session", async () => {
  const otherTabId = tabId + 1;
  const sw = await setUpServiceWorker();
  const startError = await sw.startMonitoring(otherTabId);
  expect(startError).toBeUndefined();
  // The debugger is detached, but the tab tracing stop is not saved.
  const saveError = new Error("Failed to save");
  sw.fake.chrome.storage.session.set.mockRejectedValueOnce(saveError);
  const failedStopError = await sw.stopMonitoring(otherTabId);
  expect(failedStopError).toBeInstanceOf(Error);
  // A start on another tab closes the earlier tracing session and starts a new one.
  const restartError = await sw.startMonitoring(tabId);
  expect(restartError).toBeUndefined();

  // The user retries the stop from the earlier side panel.
  const retriedStopError = await sw.stopMonitoring(otherTabId);

  expect(retriedStopError).toBeInstanceOf(Error);
  expect(await getAttachedTabIds(sw.fake)).toEqual([tabId]);
  await emitSamlAuthnRequest(sw);
  expect(await sw.getSessionSummaries(tabId)).toEqual([
    expect.objectContaining({ capturing: true }),
  ]);
  const stopError = await sw.stopMonitoring(tabId);
  expect(stopError).toBeUndefined();
  expect(await getAttachedTabIds(sw.fake)).toEqual([]);
});
