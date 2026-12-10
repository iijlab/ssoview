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
