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
  const sw = await setUpServiceWorker();

  const startError = await sw.startMonitoring(tabId);
  expect(startError).toBeUndefined();
  await emitSamlAuthnRequest(sw);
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
    }),
  ]);
  expect(sw.terminations).toEqual([{ tabId, summaries }]);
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
