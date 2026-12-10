/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { Base64 } from "js-base64";
import { expect, vi } from "vitest";
import type { installFakeChrome } from "@/test-support/fake-chrome.ts";
import { installServiceWorkerEnvironment } from "@/test-support/service-worker-environment.ts";

export const tabId = 1;
export const makeAuthnRequestXml = (authnId: string) =>
  `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="${authnId}" Version="2.0"/>`;
export const makeResponseXml = (authnId: string, responseId: string) =>
  `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="${responseId}" InResponseTo="${authnId}">` +
  '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>' +
  "</samlp:Response>";
export const authnRequestXml = makeAuthnRequestXml("authn-1");
export const responseXml = makeResponseXml("authn-1", "response-1");
// A successful Response whose assertion is signed with RSA-SHA1 and a SHA-1 digest.
export const sha1SignedResponseXml =
  '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"' +
  ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="response-1" InResponseTo="authn-1">' +
  '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>' +
  '<saml:Assertion ID="assertion-1">' +
  '<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo>' +
  '<ds:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>' +
  '<ds:Reference URI="#assertion-1">' +
  '<ds:DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/>' +
  "<ds:DigestValue>c3ludGhldGlj</ds:DigestValue>" +
  "</ds:Reference></ds:SignedInfo>" +
  "<ds:SignatureValue>c3ludGhldGlj</ds:SignatureValue></ds:Signature>" +
  "</saml:Assertion>" +
  "</samlp:Response>";
export function requestEvent(
  requestId: string,
  url: string,
  body?: string,
): Protocol.Fetch.RequestPausedEvent {
  return {
    requestId,
    frameId: "frame-1",
    resourceType: "Document",
    request: {
      url,
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/x-www-form-urlencoded" },
      initialPriority: "VeryHigh",
      referrerPolicy: "no-referrer",
      ...(body === undefined
        ? {}
        : { hasPostData: true, postDataEntries: [{ bytes: Base64.encode(body) }] }),
    },
  };
}

// Builds the inputs (paused requests/responses in order) and the bodies returned to
// Fetch.getResponseBody. Fixtures are encoded independently of the production SAML decoder.
export async function buildScenario({
  samlRequestXml = authnRequestXml,
  samlResponseXml = responseXml,
  requestIdSuffix = "",
} = {}) {
  const compressed = new Blob([samlRequestXml])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  const encodedRequest = Base64.fromUint8Array(
    new Uint8Array(await new Response(compressed).arrayBuffer()),
  );
  const idpUrl = `https://idp.example.com/sso?${new URLSearchParams({ SAMLRequest: encodedRequest })}`;
  const postBody = new URLSearchParams({ SAMLResponse: Base64.encode(samlResponseXml) }).toString();
  const loginHtml = `<form method="post" action="https://sp.example.com/acs"><input name="SAMLResponse" value="${Base64.encode(samlResponseXml)}"></form>`;
  const resourceHtml = "<html><body>Signed in</body></html>";

  const resource = requestEvent(`resource${requestIdSuffix}`, "https://sp.example.com/resource");
  const login = requestEvent(`login${requestIdSuffix}`, idpUrl);
  const assertion = requestEvent(
    `assertion${requestIdSuffix}`,
    "https://sp.example.com/acs",
    postBody,
  );
  const events: Protocol.Fetch.RequestPausedEvent[] = [
    resource,
    {
      ...resource,
      responseStatusCode: 302,
      responseHeaders: [{ name: "Location", value: idpUrl }],
    },
    login,
    {
      ...login,
      responseStatusCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/html" }],
    },
    assertion,
    {
      ...assertion,
      responseStatusCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/html" }],
    },
  ];
  const responseBodies = new Map<string, Protocol.Fetch.GetResponseBodyResponse>([
    [login.requestId, { body: loginHtml, base64Encoded: false }],
    [assertion.requestId, { body: resourceHtml, base64Encoded: false }],
  ]);

  return { events, responseBodies, postBody, loginHtml, resourceHtml };
}

export async function setUpServiceWorker({
  responseBodies = new Map<Protocol.Fetch.RequestId, Protocol.Fetch.GetResponseBodyResponse>(),
} = {}) {
  const environment = installServiceWorkerEnvironment();
  const { fake } = environment;
  for (const [requestId, body] of responseBodies) {
    fake.responseBodies.set(requestId, body);
  }
  vi.resetModules();
  await import("@/service-worker/index.ts");
  const { startMonitoring, stopMonitoring } = await import("@/common/rpc.ts");
  const { subscribeSessionUpdateEvent, subscribeCaptureTerminatedEvent } =
    await import("@/common/pubsub.ts");
  const { getSessionSummaries } = await import("@/common/services/session-manager.ts");
  const { getSessionData, loadFlowData } = await import("@/report-page/app-builders.ts");

  const updates: {
    tabId: number;
    sessionId: string;
    summaries: Awaited<ReturnType<typeof getSessionSummaries>>;
  }[] = [];
  const subscribeError = subscribeSessionUpdateEvent((tabId, sessionId) => {
    const read = getSessionSummaries(tabId).then((summaries) => {
      updates.push({ tabId, sessionId, summaries });
    });
    // PubSub does not await subscribers. The environment waits for the reads before removing the
    // fake.
    environment.track(read);
    return read;
  });
  expect(subscribeError).toBeUndefined();
  const terminations: {
    tabId: number;
    summaries: Awaited<ReturnType<typeof getSessionSummaries>>;
  }[] = [];
  const terminated = vi.fn(async (tabId: number) => {
    const read = getSessionSummaries(tabId).then((summaries) => {
      terminations.push({ tabId, summaries });
    });
    environment.track(read);
    return read;
  });
  const subscribeTerminationError = subscribeCaptureTerminatedEvent(terminated);
  expect(subscribeTerminationError).toBeUndefined();

  return {
    fake,
    waitForNotificationReads: environment.waitForTracked,
    updates,
    terminated,
    terminations,
    startMonitoring,
    stopMonitoring,
    getSessionSummaries,
    getSessionData,
    loadFlowData,
    takeWarnings: environment.takeWarnings,
  };
}

// The listener returns void; continuation is the observable end of ingestion.
export async function emitAndWaitForContinuation(
  fake: ReturnType<typeof installFakeChrome>,
  event: Protocol.Fetch.RequestPausedEvent,
) {
  const method =
    event.responseStatusCode === undefined ? "Fetch.continueRequest" : "Fetch.continueResponse";
  const sentBefore = fake.chrome.debugger.sendCommand.mock.calls.length;
  fake.emitRequestPaused(tabId, event);
  await vi.waitFor(
    () => {
      expect(fake.chrome.debugger.sendCommand.mock.calls.slice(sentBefore)).toContainEqual([
        { tabId },
        method,
        expect.objectContaining({ requestId: event.requestId }),
      ]);
    },
    { interval: 1 },
  );
}
