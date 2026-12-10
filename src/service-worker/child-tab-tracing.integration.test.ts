/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it, vi } from "vitest";
import { installServiceWorkerEnvironment } from "@/test-support/service-worker-environment.ts";

declare function setImmediate(callback: () => void): unknown;

// The tab where the tracing starts, the tab it opens (a child), and the tab that child opens.
const parentTabId = 1;
const childTabId = 2;
const grandchildTabId = 3;

// Installs the fake Chrome API and loads the service worker entry point.
async function setUpServiceWorker() {
  const environment = installServiceWorkerEnvironment();
  const { fake } = environment;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.resetModules();
  await import("@/service-worker/index.ts");
  const { startMonitoring, stopMonitoring } = await import("@/common/rpc.ts");
  const { subscribeCaptureTerminatedEvent } = await import("@/common/pubsub.ts");
  const { findAllTracingLifecycleEvents } =
    await import("@/core/tracing/tracing-event-repository.ts");
  const { runTracingControl } = await import("@/service-worker/tracing-control-serializer.ts");

  const terminatedTabIds: number[] = [];
  const subscribeError = subscribeCaptureTerminatedEvent(async (tabId) => {
    terminatedTabIds.push(tabId);
  });
  expect(subscribeError).toBeUndefined();

  // Waits until the tracing controls that are queued, and the ones they queue, have finished.
  // setImmediate, unlike setTimeout(0), is not delayed to 1 ms, which made the order tests slow.
  async function drain() {
    for (let i = 0; i < 2; i++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      await runTracingControl(async () => {});
    }
  }

  async function attachedTabIds() {
    const targets = await fake.chrome.debugger.getTargets();
    return targets.map((target) => target.tabId).toSorted((a, b) => a - b);
  }

  async function lifecycleEvents() {
    const events = await findAllTracingLifecycleEvents();
    if (events instanceof Error) throw events;
    return events;
  }

  async function lifecycleEventsOf(types: string[]) {
    return (await lifecycleEvents()).filter((event) => types.includes(event.type));
  }

  // The tracing session that the lifecycle events show as started and not stopped.
  async function ongoingTracingSessionId() {
    const latest = (await lifecycleEventsOf(["TracingStarted", "TracingStopped"])).at(-1);
    return latest?.type === "TracingStarted" ? latest.id : undefined;
  }

  // The tabs whose tab tracing the lifecycle events show as started and not stopped in the
  // ongoing tracing session.
  async function recordedTabTracings() {
    const recorded = new Map<number, { tabId: number; openerTabId: number | undefined }>();
    for (const event of await lifecycleEvents()) {
      if (event.type === "TracingStarted" || event.type === "TracingStopped") {
        recorded.clear();
      } else if (event.type === "TabTracingStarted") {
        recorded.set(event.tabId, { tabId: event.tabId, openerTabId: event.openerTabId });
      } else if (event.type === "TabTracingStopped") {
        recorded.delete(event.tabId);
      }
    }
    return [...recorded.values()];
  }

  return {
    fake,
    terminatedTabIds,
    startMonitoring,
    stopMonitoring,
    ongoingTracingSessionId,
    drain,
    attachedTabIds,
    lifecycleEvents,
    lifecycleEventsOf,
    recordedTabTracings,
  };
}

type ServiceWorker = Awaited<ReturnType<typeof setUpServiceWorker>>;

async function startTracingOn(sw: ServiceWorker) {
  const startError = await sw.startMonitoring(parentTabId);
  expect(startError).toBeUndefined();
  expect(await sw.attachedTabIds()).toEqual([parentTabId]);
}

// Starts the tracing on the parent tab and opens a child from it.
async function startTracingWithChild(sw: ServiceWorker) {
  await startTracingOn(sw);
  sw.fake.openTab(childTabId, parentTabId);
  await sw.drain();
  expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
}

describe("a tab opened from the traced tab", () => {
  it("is traced in the same tracing session", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);

    sw.fake.openTab(childTabId, parentTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
    expect(await sw.recordedTabTracings()).toEqual([
      { tabId: parentTabId, openerTabId: undefined },
      { tabId: childTabId, openerTabId: parentTabId },
    ]);
    const events = await sw.lifecycleEvents();
    expect(events.map((event) => event.type)).toEqual([
      "TracingStarted",
      "TabTracingStarted",
      "DebuggingStarted",
      "TabTracingStarted",
      "DebuggingStarted",
    ]);
    expect(events[3]).toMatchObject({ tabId: childTabId, openerTabId: parentTabId });
    expect(events[1]).not.toHaveProperty("openerTabId");
    expect(await sw.ongoingTracingSessionId()).toBeDefined();
    expect(sw.terminatedTabIds).toEqual([]);
  });
});

describe("a tab that is not opened from the traced tab", () => {
  it("is not traced when a child of the traced tab opens it", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    sw.fake.openTab(grandchildTabId, childTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
    expect(await sw.recordedTabTracings()).toHaveLength(2);
  });
});

describe("when a child tab ends", () => {
  it("keeps tracing when the user closes it", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    sw.fake.closeTab(childTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId]);
    expect(await sw.recordedTabTracings()).toEqual([
      { tabId: parentTabId, openerTabId: undefined },
    ]);
    expect(await sw.lifecycleEventsOf(["TracingStopped"])).toEqual([]);
    expect(await sw.ongoingTracingSessionId()).toBeDefined();
    // The parent tab is still being debugged.
    expect(await sw.lifecycleEventsOf(["DebuggingStopped"])).not.toContainEqual(
      expect.objectContaining({ tabId: parentTabId }),
    );
    expect(sw.terminatedTabIds).toEqual([]);
    expect(sw.fake.chrome.action.setBadgeText).not.toHaveBeenCalledWith(
      { text: "" },
      expect.any(Function),
    );
  });
});

describe("when the tracing ends", () => {
  async function expectEverythingStopped(sw: ServiceWorker) {
    expect(await sw.attachedTabIds()).toEqual([]);
    expect(await sw.recordedTabTracings()).toEqual([]);
    expect(await sw.ongoingTracingSessionId()).toBeUndefined();
    const events = await sw.lifecycleEvents();
    expect(events.filter((event) => event.type === "TracingStopped")).toHaveLength(1);
    for (const tabId of [parentTabId, childTabId]) {
      expect(events).toContainEqual(expect.objectContaining({ type: "TabTracingStopped", tabId }));
      expect(events).toContainEqual(expect.objectContaining({ type: "DebuggingStopped", tabId }));
    }
  }

  it("stops the child tabs when the user stops tracing", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    const stopError = await sw.stopMonitoring(parentTabId);

    expect(stopError).toBeUndefined();
    await expectEverythingStopped(sw);
    expect(sw.terminatedTabIds).toEqual([]);
    expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
      { text: "" },
      expect.any(Function),
    );
  });
});
