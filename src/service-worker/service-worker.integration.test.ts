/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { Base64 } from "js-base64";
import { expect, it, vi } from "vitest";
import {
  emitAndWaitForContinuation,
  requestEvent,
  setUpServiceWorker,
  tabId,
} from "@/test-support/service-worker-scenario.ts";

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

it("publishes a flow update to the side panel after starting through RPC", async () => {
  const sw = await setUpServiceWorker();
  expect(await sw.startMonitoring(tabId)).toBeUndefined();
  const authnRequest =
    '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="authn-1" Version="2.0"/>';
  const body = new URLSearchParams({ SAMLRequest: Base64.encode(authnRequest) }).toString();

  await emitAndWaitForContinuation(
    sw.fake,
    requestEvent("authn-request", "https://idp.example.com/sso", body),
  );
  await sw.waitForNotificationReads();

  const summaries = await sw.getSessionSummaries(tabId);
  expect(summaries).toEqual([expect.objectContaining({ capturing: true, status: "in_progress" })]);
  expect(sw.updates).toEqual([{ tabId, sessionId: expect.any(String), summaries }]);
  expect(await sw.stopMonitoring(tabId)).toBeUndefined();
});
