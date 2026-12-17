/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { describe, expect, it, vi } from "vitest";
import { installServiceWorkerEnvironment } from "@/test-support/service-worker-environment.ts";

declare function setImmediate(callback: () => void): unknown;

const parentTabId = 1;
const childTabId = 2;
const grandchildTabId = 3;
const untracedOpenerTabId = 99;
const untracedChildTabId = 4;

// The warning when the child tab has closed by the time the service worker attaches to it.
const childTabClosedWarning = [
  "Failed to handle the created tab:",
  {
    tabId: childTabId,
    error: expect.objectContaining({
      cause: expect.objectContaining({ message: `No tab with given id ${childTabId}.` }),
    }),
  },
];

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
  const { findHttpRequestByFetchRequestId } =
    await import("@/core/http/http-message-repository.ts");
  const { runTracingControl } = await import("@/service-worker/tracing-control-serializer.ts");
  const { isTabTracingTerminated } = await import("@/core/tracing/tab-tracing-query.ts");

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

  async function ongoingTracingSessionId() {
    const latest = (await lifecycleEventsOf(["TracingStarted", "TracingStopped"])).at(-1);
    return latest?.type === "TracingStarted" ? latest.id : undefined;
  }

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

  async function tracingRequestFromTab(tabId: number, fetchRequestId: string) {
    const sessionId = await ongoingTracingSessionId();
    if (sessionId === undefined) throw new Error("No tracing");
    const request = await findHttpRequestByFetchRequestId(sessionId, tabId, fetchRequestId);
    if (request instanceof Error) throw request;
    return request;
  }

  async function tabTracingTerminated(tabId: number, at: string) {
    return isTabTracingTerminated(await lifecycleEvents(), tabId, at);
  }

  return {
    fake,
    takeWarnings: environment.takeWarnings,
    finish: environment.finish,
    terminatedTabIds,
    startMonitoring,
    stopMonitoring,
    ongoingTracingSessionId,
    drain,
    attachedTabIds,
    lifecycleEvents,
    lifecycleEventsOf,
    recordedTabTracings,
    tracingRequestFromTab,
    tabTracingTerminated,
  };
}

type ServiceWorker = Awaited<ReturnType<typeof setUpServiceWorker>>;

async function startTracingOn(sw: ServiceWorker) {
  const startError = await sw.startMonitoring(parentTabId);
  expect(startError).toBeUndefined();
  expect(await sw.attachedTabIds()).toEqual([parentTabId]);
}

async function startTracingWithChild(sw: ServiceWorker) {
  await startTracingOn(sw);
  sw.fake.openTab(childTabId, parentTabId);
  await sw.drain();
  expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
}

function requestPausedEvent(requestId: string): Protocol.Fetch.RequestPausedEvent {
  return {
    requestId,
    frameId: "frame-1",
    resourceType: "Document",
    request: {
      url: "https://sp.example.com/resource",
      method: "GET",
      headers: {},
      initialPriority: "VeryHigh",
      referrerPolicy: "no-referrer",
    },
  };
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

  it("is traced as soon as it opens, so that its first request is paused", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    sw.fake.emitRequestPaused(childTabId, requestPausedEvent("child-request"));
    await vi.waitFor(
      () => {
        expect(sw.fake.chrome.debugger.sendCommand).toHaveBeenCalledWith(
          { tabId: childTabId },
          "Fetch.continueRequest",
          expect.objectContaining({ requestId: "child-request" }),
        );
      },
      { interval: 1 },
    );

    expect(await sw.tracingRequestFromTab(childTabId, "child-request")).toMatchObject({
      type: "Request",
      tabId: childTabId,
      fetchRequestId: "child-request",
    });
  });

  it("is not traced when it opens after the tracing stopped", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);
    expect(await sw.stopMonitoring(parentTabId)).toBeUndefined();

    sw.fake.openTab(childTabId, parentTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([]);
    expect(await sw.lifecycleEventsOf(["TabTracingStarted"])).toHaveLength(1);
  });

  it("is not traced when no tracing has started", async () => {
    const sw = await setUpServiceWorker();

    sw.fake.openTab(childTabId, parentTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([]);
    expect(await sw.lifecycleEvents()).toEqual([]);
  });

  it("is traced once even when Chrome reports it twice", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    sw.fake.openTab(childTabId, parentTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
    expect(await sw.lifecycleEventsOf(["TabTracingStarted"])).toHaveLength(2);
  });
});

describe("a child tab that the predicted attach attached to", () => {
  it("is taken over without attaching again, so that its first request is captured", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);

    sw.fake.createTab(childTabId, parentTabId);
    await sw.fake.attachAsPredicted(childTabId);
    sw.fake.emitRequestPaused(childTabId, requestPausedEvent("child-first-request"));
    sw.fake.openTab(childTabId, parentTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
    expect(await sw.recordedTabTracings()).toEqual([
      { tabId: parentTabId, openerTabId: undefined },
      { tabId: childTabId, openerTabId: parentTabId },
    ]);
    expect((await sw.lifecycleEvents()).map((event) => event.type)).toEqual([
      "TracingStarted",
      "TabTracingStarted",
      "DebuggingStarted",
      "TabTracingStarted",
      "DebuggingStarted",
    ]);
    await vi.waitFor(
      async () => {
        expect(await sw.tracingRequestFromTab(childTabId, "child-first-request")).toMatchObject({
          type: "Request",
          tabId: childTabId,
        });
      },
      { interval: 1 },
    );
    expect(sw.takeWarnings()).toEqual([]);
  });

  it("is taken over even when another debugger is also attached to it", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);

    sw.fake.attachOtherDebugger(childTabId);
    await sw.fake.attachAsPredicted(childTabId);
    sw.fake.openTab(childTabId, parentTabId);
    await sw.drain();

    expect(await sw.recordedTabTracings()).toEqual([
      { tabId: parentTabId, openerTabId: undefined },
      { tabId: childTabId, openerTabId: parentTabId },
    ]);
    expect(sw.takeWarnings()).toEqual([]);
  });

  it("is not traced when another debugger is attached to it", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);

    sw.fake.attachOtherDebugger(childTabId);
    sw.fake.openTab(childTabId, parentTabId);
    await sw.drain();

    expect(await sw.recordedTabTracings()).toEqual([
      { tabId: parentTabId, openerTabId: undefined },
    ]);
    expect(await sw.lifecycleEventsOf(["DebuggingStarted"])).toHaveLength(1);
    expect(sw.takeWarnings()).toEqual([
      [
        "Failed to handle the created tab:",
        {
          tabId: childTabId,
          error: expect.objectContaining({ message: "Another debugger is attached" }),
        },
      ],
    ]);
    expect(await sw.ongoingTracingSessionId()).toBeDefined();
  });
});

describe("a tab that the predicted attach attached to although it is not a child tab", () => {
  it.each([
    ["has no opener", undefined],
    ["an untraced tab opened", untracedOpenerTabId],
    ["a child tab opened", childTabId],
  ])("is detached when it %s", async (_, openerTabId) => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    await sw.fake.attachAsPredicted(untracedChildTabId);
    sw.fake.openTab(untracedChildTabId, openerTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
    expect(await sw.recordedTabTracings()).toHaveLength(2);
    expect(await sw.lifecycleEventsOf(["DebuggingStarted", "DebuggingStopped"])).toHaveLength(2);
  });

  it("has no request saved and is detached when its request pauses before tabs.onCreated", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    await sw.fake.attachAsPredicted(untracedChildTabId);
    sw.fake.emitRequestPaused(untracedChildTabId, requestPausedEvent("unrelated-request"));

    await vi.waitFor(async () =>
      expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]),
    );
    expect(await sw.tracingRequestFromTab(untracedChildTabId, "unrelated-request")).toBeUndefined();
  });

  it("has no request saved and is detached when the predicted attach came late", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    await attachLate(sw);

    sw.fake.emitRequestPaused(untracedChildTabId, requestPausedEvent("unrelated-request"));

    await vi.waitFor(async () =>
      expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]),
    );
    expect(await sw.tracingRequestFromTab(untracedChildTabId, "unrelated-request")).toBeUndefined();
    expect(await sw.lifecycleEventsOf(["DebuggingStopped"])).toEqual([]);
  });

  it("has no request saved when it closes before the service worker can tell whether to capture it", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    await attachLate(sw);

    sw.fake.emitRequestPaused(untracedChildTabId, requestPausedEvent("unrelated-request"));
    sw.fake.closeTab(untracedChildTabId);
    await sw.drain();

    expect(await sw.tracingRequestFromTab(untracedChildTabId, "unrelated-request")).toBeUndefined();
    await vi.waitFor(() =>
      expect(vi.mocked(console.warn).mock.calls.map(([message]) => message)).toEqual([
        "Failed to decide whether to capture the tab:",
        "Failed to release the tab:",
      ]),
    );
    sw.takeWarnings();
    expect(vi.mocked(console.error).mock.calls.map(([message]) => message)).toEqual([
      "Failed to send Fetch.continueRequest command:",
    ]);
    vi.mocked(console.error).mockClear();
  });

  async function attachLate(sw: ServiceWorker) {
    sw.fake.openTab(untracedChildTabId);
    await sw.drain();
    await sw.fake.attachAsPredicted(untracedChildTabId);
    expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId, untracedChildTabId]);
  }

  it("is detached when the user stops tracing, if the predicted attach came late", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    await attachLate(sw);

    expect(await sw.stopMonitoring(parentTabId)).toBeUndefined();

    expect(await sw.attachedTabIds()).toEqual([]);
  });

  it("is detached when the traced tab closes, if the predicted attach came late", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    await attachLate(sw);

    sw.fake.closeTab(parentTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([]);
  });

  it("is detached when the next tracing starts", async () => {
    const sw = await setUpServiceWorker();
    await sw.fake.attachAsPredicted(untracedChildTabId);

    await startTracingOn(sw);

    expect(await sw.lifecycleEventsOf(["DebuggingStopped"])).toEqual([]);
  });

  it("is left alone when another debugger is attached to it", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    sw.fake.attachOtherDebugger(untracedChildTabId);

    expect(await sw.stopMonitoring(parentTabId)).toBeUndefined();

    expect(await sw.attachedTabIds()).toEqual([untracedChildTabId]);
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

  it("is not traced when an untraced tab opens it", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);

    sw.fake.openTab(untracedChildTabId, untracedOpenerTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId]);
    expect(await sw.recordedTabTracings()).toHaveLength(1);
  });

  it("is not traced when it has no opener", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);

    sw.fake.openTab(untracedChildTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId]);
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

  it("keeps tracing the parent tab without re-attaching when Chrome detaches it", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    const tracedAt = new Date().toISOString();

    sw.fake.detachWithTabOpen(childTabId);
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
    expect(await sw.tabTracingTerminated(childTabId, tracedAt)).toBe(true);
    expect(await sw.tabTracingTerminated(parentTabId, tracedAt)).toBe(false);
  });

  it("stops tracing everything when the user detaches the debugger from the banner", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    const tracedAt = new Date().toISOString();

    sw.fake.cancelDebugger();
    await sw.drain();

    expect(await sw.tabTracingTerminated(parentTabId, tracedAt)).toBe(true);
    expect(await sw.tabTracingTerminated(childTabId, tracedAt)).toBe(true);
    expect(await sw.attachedTabIds()).toEqual([]);
    expect(await sw.recordedTabTracings()).toEqual([]);
    expect(await sw.lifecycleEventsOf(["TracingStopped"])).toHaveLength(1);
    // The stop of the tracing session clears every tab from recordedTabTracings, so check the stop
    // of each tab tracing as well.
    const tabTracingStops = await sw.lifecycleEventsOf(["TabTracingStopped"]);
    expect(tabTracingStops).toHaveLength(2);
    expect(tabTracingStops).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tabId: parentTabId }),
        expect.objectContaining({ tabId: childTabId }),
      ]),
    );
    expect(await sw.ongoingTracingSessionId()).toBeUndefined();
    expect(sw.terminatedTabIds).toEqual([parentTabId]);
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
    const tracedAt = new Date().toISOString();

    const stopError = await sw.stopMonitoring(parentTabId);

    expect(stopError).toBeUndefined();
    await expectEverythingStopped(sw);
    expect(sw.terminatedTabIds).toEqual([]);
    expect(await sw.tabTracingTerminated(parentTabId, tracedAt)).toBe(false);
    expect(await sw.tabTracingTerminated(childTabId, tracedAt)).toBe(false);
    expect(sw.fake.chrome.action.setBadgeText).toHaveBeenLastCalledWith(
      { text: "" },
      expect.any(Function),
    );
  });

  it("stops the child tabs when the side panel closes", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    const tracedAt = new Date().toISOString();

    sw.fake.closeSidePanel(parentTabId);
    await sw.drain();

    await expectEverythingStopped(sw);
    expect(sw.terminatedTabIds).toEqual([]);
    expect(await sw.tabTracingTerminated(parentTabId, tracedAt)).toBe(false);
    expect(await sw.tabTracingTerminated(childTabId, tracedAt)).toBe(false);
  });

  it("stops the child tabs and reports it once when the traced tab closes", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    const tracedAt = new Date().toISOString();

    sw.fake.closeTab(parentTabId, { sidePanelOpen: false });
    await sw.drain();

    await expectEverythingStopped(sw);
    expect(sw.terminatedTabIds).toEqual([parentTabId]);
    expect(await sw.tabTracingTerminated(parentTabId, tracedAt)).toBe(true);
    expect(await sw.tabTracingTerminated(childTabId, tracedAt)).toBe(true);
  });

  it("stops the child tabs without a report when the traced tab closes with its side panel", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    const tracedAt = new Date().toISOString();

    sw.fake.closeTab(parentTabId);
    await sw.drain();

    await expectEverythingStopped(sw);
    expect(sw.terminatedTabIds).toEqual([]);
    // Closing the side panel stops the child tab before onDetach records the parent tab's stop.
    expect(await sw.tabTracingTerminated(parentTabId, tracedAt)).toBe(true);
    expect(await sw.tabTracingTerminated(childTabId, tracedAt)).toBe(true);
  });

  it("stops the child tabs that Chrome detached before the user stops tracing", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    sw.fake.chrome.debugger.attach.mockRejectedValueOnce(new Error("Cannot attach"));
    sw.fake.detachWithTabOpen(childTabId);
    await sw.drain();

    expect(await sw.stopMonitoring(parentTabId)).toBeUndefined();

    expect(await sw.attachedTabIds()).toEqual([]);
    expect(await sw.lifecycleEventsOf(["TracingStopped"])).toHaveLength(1);
  });

  it("keeps the side panel open and the tracing going when a child tab's panel closes", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);

    sw.fake.closeSidePanel(childTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
    expect(await sw.lifecycleEventsOf(["TracingStopped"])).toEqual([]);
    // Only the parent tab's panel stops the tracing, so closing another panel is not a failure.
  });
});

describe("a request to stop tracing that names a child tab", () => {
  it("returns an error and changes nothing", async () => {
    const sw = await setUpServiceWorker();
    await startTracingWithChild(sw);
    const eventsBefore = await sw.lifecycleEvents();

    const stopError = await sw.stopMonitoring(childTabId);

    expect(stopError).toBeInstanceOf(Error);
    expect(await sw.attachedTabIds()).toEqual([parentTabId, childTabId]);
    expect(await sw.lifecycleEvents()).toEqual(eventsBefore);
    expect(await sw.ongoingTracingSessionId()).toBeDefined();
    expect(sw.terminatedTabIds).toEqual([]);
  });
});

describe("a child tab that closes before it is attached", () => {
  it("leaves no debugger and keeps tracing", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);

    // The attach is queued behind the start, and Chrome has closed the tab by the time it runs.
    sw.fake.openTab(childTabId, parentTabId);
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
    expect(sw.takeWarnings()).toEqual([childTabClosedWarning]);
  });
});

//
// The orders of the events that can overlap
//
// Chrome fires these events whenever they happen, and the service worker handles them one at a
// time. Each order of the actions below is run twice: once letting the service worker catch up
// after every event, and once firing them back to back so that Chrome's state runs ahead of what
// the service worker has handled. In both, the state at the end must satisfy the same invariants.
// Mixes of the two, such as waiting after some events only, are not run.
//

type Action = "openChild" | "openOthers" | "closeChild" | "endTracing" | "closeParentTab";
type EndTracing = "stop" | "closeSidePanel" | "banner";

const actions: Action[] = ["openChild", "openOthers", "closeChild", "endTracing", "closeParentTab"];

// A tab has to open before the tab it opens, or before it closes.
function isValidOrder(order: Action[]) {
  const openChildIndex = order.indexOf("openChild");
  for (const dependent of ["openOthers", "closeChild"] as const) {
    const dependentIndex = order.indexOf(dependent);
    if (dependentIndex !== -1 && (openChildIndex === -1 || dependentIndex < openChildIndex)) {
      return false;
    }
  }
  return true;
}

function permutations<T>(items: T[]): T[][] {
  if (items.length === 0) {
    return [[]];
  }
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [
      item,
      ...rest,
    ]),
  );
}

// Every valid order of the actions, and every valid order of fewer of them, once each.
const orders = [
  ...new Set(
    permutations(actions)
      .flatMap((order) => order.map((_, length) => order.slice(0, length + 1)).filter(isValidOrder))
      .map((order) => order.join(",")),
  ),
].map((order) => order.split(",") as Action[]);

type Mode = "waitForEachEvent" | "backToBack";

async function runOrder(order: Action[], endTracing: EndTracing, mode: Mode) {
  const sw = await setUpServiceWorker();
  await startTracingOn(sw);

  const pendingStops: Promise<unknown>[] = [];
  for (const action of order) {
    switch (action) {
      case "openChild":
        sw.fake.openTab(childTabId, parentTabId);
        break;
      case "openOthers":
        sw.fake.openTab(grandchildTabId, childTabId);
        sw.fake.openTab(untracedChildTabId, untracedOpenerTabId);
        break;
      case "closeChild":
        sw.fake.closeTab(childTabId);
        break;
      case "endTracing":
        if (endTracing === "stop") {
          pendingStops.push(sw.stopMonitoring(parentTabId));
        } else if (endTracing === "closeSidePanel") {
          sw.fake.closeSidePanel(parentTabId);
        } else {
          sw.fake.cancelDebugger();
        }
        break;
      case "closeParentTab":
        sw.fake.closeTab(parentTabId, { sidePanelOpen: false });
        break;
    }
    if (mode === "waitForEachEvent") {
      await sw.drain();
    }
  }
  await Promise.all(pendingStops);
  await sw.drain();

  return sw;
}

async function expectInvariants(
  sw: ServiceWorker,
  order: Action[],
  endTracing: EndTracing,
  mode: Mode,
) {
  const fired = new Set(order);
  const parentEnded = fired.has("endTracing") || fired.has("closeParentTab");
  const attached = await sw.attachedTabIds();
  const recorded = await sw.recordedTabTracings();
  const events = await sw.lifecycleEvents();
  const tracingEvents = events.filter(
    (event) => event.type === "TracingStarted" || event.type === "TracingStopped",
  );
  const ongoing = tracingEvents.at(-1)?.type === "TracingStarted";

  // Only the traced tab and the tab it opened are ever traced.
  for (const event of events) {
    if (event.type === "TabTracingStarted" || event.type === "DebuggingStarted") {
      expect([parentTabId, childTabId]).toContain(event.tabId);
    }
  }
  // The child is traced when it opens before the traced tab ends, and not after.
  const parentEndIndex = order.findIndex((a) => a === "endTracing" || a === "closeParentTab");
  const childOpenedWhileTracing =
    fired.has("openChild") &&
    (parentEndIndex === -1 || order.indexOf("openChild") < parentEndIndex);
  // When the events come back to back, Chrome may have detached the parent tab's debugger before
  // the service worker handles the child, and then the child is not traced either.
  const parentDetachedByChrome =
    fired.has("closeParentTab") || (fired.has("endTracing") && endTracing === "banner");
  const childStarts = events.filter(
    (event) => event.type === "TabTracingStarted" && event.tabId === childTabId,
  ).length;
  if (!childOpenedWhileTracing) {
    expect(childStarts).toBe(0);
  } else if (mode === "backToBack" && parentDetachedByChrome) {
    expect(childStarts).toBeLessThanOrEqual(1);
  } else {
    expect(childStarts).toBe(1);
  }
  expect(tracingEvents.map((event) => event.type)).toEqual(
    parentEnded ? ["TracingStarted", "TracingStopped"] : ["TracingStarted"],
  );
  expect(ongoing).toBe(!parentEnded);

  // No debugger is left once the tracing is over.
  if (!ongoing) {
    expect(attached).toEqual([]);
  }
  expect(attached.filter((tabId) => tabId === grandchildTabId)).toEqual([]);
  expect(attached.filter((tabId) => tabId === untracedChildTabId)).toEqual([]);

  // Every attached tab is recorded, and every recorded tab is open and attached.
  expect(recorded.map((tabTracing) => tabTracing.tabId).toSorted((a, b) => a - b)).toEqual(
    attached,
  );
  if (ongoing) {
    const childAttached = fired.has("openChild") && !fired.has("closeChild");
    expect(attached).toEqual(childAttached ? [parentTabId, childTabId] : [parentTabId]);
  }

  // Only the end of the traced tab is reported, and only once.
  expect(sw.terminatedTabIds.length).toBeLessThanOrEqual(1);
  for (const tabId of sw.terminatedTabIds) {
    expect(tabId).toBe(parentTabId);
  }
  if (!fired.has("closeParentTab") && !(fired.has("endTracing") && endTracing === "banner")) {
    expect(sw.terminatedTabIds).toEqual([]);
  }

  // When the events come back to back, the child tab can close before the service worker attaches
  // to it. Only a child tab whose tracing has started can cause this.
  if (mode === "backToBack" && fired.has("closeChild") && childStarts === 1) {
    const warnings = sw.takeWarnings();
    expect(warnings.length).toBeLessThanOrEqual(1);
    for (const warning of warnings) {
      expect(warning).toEqual(childTabClosedWarning);
    }
  }
}

describe("orders of opening, closing and ending", () => {
  const endTracingKinds: EndTracing[] = ["stop", "closeSidePanel", "banner"];
  const modes: Mode[] = ["waitForEachEvent", "backToBack"];

  it("has the orders it should", () => {
    // 5 actions that run, in every valid order and every valid prefix of one.
    expect(orders.length).toBeGreaterThan(50);
  });

  for (const endTracing of endTracingKinds) {
    for (const mode of modes) {
      it(`keeps the invariants when ending the tracing by ${endTracing} (${mode})`, async () => {
        for (const order of orders) {
          const sw = await runOrder(order, endTracing, mode);
          try {
            await expectInvariants(sw, order, endTracing, mode);
            await sw.finish();
          } catch (err) {
            throw new Error(`Invariant broken for order ${order.join(" > ")}`, { cause: err });
          }
        }
      }, 20_000);
    }
  }
});

describe("a tab that the parent tab opens after its stop was lost", () => {
  it("is not traced", async () => {
    const sw = await setUpServiceWorker();
    await startTracingOn(sw);
    // Chrome detaches the debugger, and none of the stops can be saved. The record still shows the
    // parent tab as traced.
    const quotaError = new Error("quota");
    sw.fake.chrome.storage.session.set.mockRejectedValue(quotaError);
    sw.fake.cancelDebugger();
    await sw.drain();
    sw.fake.chrome.storage.session.set.mockReset();
    const warnings = sw.takeWarnings();
    expect(warnings.map(([message]) => message)).toEqual([
      "Failed to save the debugging stopped event:",
      "Failed to save the tab tracing stopped event:",
      "Failed to save the tracing stopped event:",
    ]);
    // The warnings come from the writes that the test made fail.
    for (const [, { error }] of warnings) {
      expect((error as Error).cause).toBe(quotaError);
    }
    expect(await sw.recordedTabTracings()).toEqual([
      { tabId: parentTabId, openerTabId: undefined },
    ]);

    sw.fake.openTab(childTabId, parentTabId);
    await sw.drain();

    expect(await sw.attachedTabIds()).toEqual([]);
    expect(await sw.lifecycleEventsOf(["TabTracingStarted"])).toHaveLength(1);
  });
});
