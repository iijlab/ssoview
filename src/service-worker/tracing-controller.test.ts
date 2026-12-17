/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveTracingLifecycleEvent } from "@/core/tracing/tracing-event-repository.ts";
import {
  getOngoingTracingSessionId,
  getRecordedTabTracings,
  getTracedTabIds,
  isTracing,
} from "@/core/tracing/tracing-state-query.ts";
import {
  registerTabTracingTerminatedHandler,
  startTabTracing,
  stopTabTracing,
} from "@/service-worker/tab-tracing-controller.ts";
import { startWebRequestRecording } from "@/service-worker/web-request-interceptor.ts";
import {
  registerTracingTerminatedHandler,
  releaseIfStillNotToCapture,
  resumeWebRequestRecording,
  traceOrReleaseCreatedTab,
  startTracing,
  stopTracing,
} from "./tracing-controller.ts";

vi.mock("@/core/tracing/tracing-event-repository.ts", () => ({
  saveTracingLifecycleEvent: vi.fn(),
}));

vi.mock("@/core/tracing/tracing-state-query.ts", () => ({
  getOngoingTracingSessionId: vi.fn(),
  getRecordedTabTracings: vi.fn(),
  getTracedTabIds: vi.fn(),
  isTracing: vi.fn(),
}));

vi.mock("@/service-worker/tab-tracing-controller.ts", () => ({
  registerTabTracingTerminatedHandler: vi.fn(),
  startTabTracing: vi.fn(),
  stopTabTracing: vi.fn(),
}));

vi.mock("@/service-worker/web-request-interceptor.ts", () => ({
  startWebRequestRecording: vi.fn(),
  stopWebRequestRecording: vi.fn(),
}));

type TabTracingTerminatedHandler = (
  tabId: number,
  openerTabId: number | undefined,
) => Promise<void>;
type TracingTerminatedHandler = (tabId: number) => Promise<void>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info");
  vi.spyOn(console, "warn");
  vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(undefined);
  vi.mocked(getOngoingTracingSessionId).mockResolvedValue(undefined);
  vi.mocked(getTracedTabIds).mockResolvedValue([]);
  vi.mocked(isTracing).mockResolvedValue(false);
  vi.mocked(getRecordedTabTracings).mockResolvedValue([]);
  vi.mocked(startTabTracing).mockResolvedValue(undefined);
  vi.mocked(stopTabTracing).mockResolvedValue(undefined);
  getTargets.mockReset().mockResolvedValue([]);
  detach.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("chrome", { debugger: { getTargets, detach } });
});

const getTargets = vi.fn();
const detach = vi.fn();

function registerAndGetHandler(
  onTracingTerminated: TracingTerminatedHandler,
): TabTracingTerminatedHandler {
  registerTracingTerminatedHandler(onTracingTerminated);
  const handler = vi.mocked(registerTabTracingTerminatedHandler).mock.calls[0]?.[0];
  if (handler === undefined) {
    throw new Error("No tab tracing terminated handler is registered");
  }
  return handler as TabTracingTerminatedHandler;
}

function savedEventTypes(): string[] {
  return vi.mocked(saveTracingLifecycleEvent).mock.calls.map(([event]) => event.type);
}

const parentTab = { tabId: 1, openerTabId: undefined };
const childTab = { tabId: 2, openerTabId: 1 };
const secondChildTab = { tabId: 3, openerTabId: 1 };

describe("startTracing", () => {
  it("saves a TracingStarted event before starting tab tracing", async () => {
    const result = await startTracing(1);

    expect(result).toBeUndefined();
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "TracingStarted" }),
    );
    expect(startTabTracing).toHaveBeenCalledExactlyOnceWith(1);
    expect(vi.mocked(saveTracingLifecycleEvent).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(startTabTracing).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("does not start recording through webRequest when the event cannot be saved", async () => {
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(new Error("error"));

    await startTracing(1);

    expect(startWebRequestRecording).not.toHaveBeenCalled();
  });

  it("starts even when the stray predicted attaches cannot be looked up", async () => {
    getTargets.mockRejectedValue(new Error("error"));

    expect(await startTracing(1)).toBeUndefined();
    expect(startTabTracing).toHaveBeenCalledExactlyOnceWith(1);
    expect(detach).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith("Failed to get debugger targets:", {
      error: new Error("error"),
    });
  });

  it("closes tracing and returns the error when tab tracing cannot be started", async () => {
    const error = new Error("error");
    vi.mocked(startTabTracing).mockResolvedValue(error);

    const result = await startTracing(1);

    expect(result).toBe(error);
    expect(savedEventTypes()).toEqual(["TracingStarted", "TracingStopped"]);
  });

  it("does not start tab tracing when the event cannot be saved", async () => {
    const error = new Error("error");
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(error);

    const result = await startTracing(1);

    expect(result).toBe(error);
    expect(startTabTracing).not.toHaveBeenCalled();
  });

  it("closes stale tracing before starting anew", async () => {
    vi.mocked(getOngoingTracingSessionId).mockResolvedValue("tracing-session-1");

    const result = await startTracing(1);

    expect(result).toBeUndefined();
    expect(savedEventTypes()).toEqual(["TracingStopped", "TracingStarted"]);
    expect(startTabTracing).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("does not start again while tracing is in progress", async () => {
    vi.mocked(getOngoingTracingSessionId).mockResolvedValue("tracing-session-1");
    vi.mocked(getTracedTabIds).mockResolvedValue([1]);
    vi.mocked(isTracing).mockResolvedValue(true);

    const result = await startTracing(1);

    expect(result).toBeUndefined();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
    expect(startTabTracing).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalled();
  });

  it("does not start when the stale tracing cannot be closed", async () => {
    const error = new Error("error");
    vi.mocked(getOngoingTracingSessionId).mockResolvedValue("tracing-session-1");
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(error);

    const result = await startTracing(1);

    expect(result).toBe(error);
    expect(startTabTracing).not.toHaveBeenCalled();
  });
});

describe("resumeWebRequestRecording", () => {
  it("does not start recording through webRequest when it cannot tell", async () => {
    const error = new Error("error");
    vi.mocked(isTracing).mockResolvedValue(error);

    await resumeWebRequestRecording();

    expect(startWebRequestRecording).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      "Failed to tell whether tracing is in progress:",
      { error },
    );
  });
});

describe("stopTracing", () => {
  beforeEach(() => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab]);
  });

  it("saves a TracingStopped event after stopping tab tracing", async () => {
    const result = await stopTracing(1);

    expect(result).toBeUndefined();
    expect(stopTabTracing).toHaveBeenCalledExactlyOnceWith(1);
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "TracingStopped" }),
    );
    expect(vi.mocked(stopTabTracing).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(saveTracingLifecycleEvent).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("returns an error and stops nothing when the tab is not traced", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([{ tabId: 2, openerTabId: undefined }]);

    const result = await stopTracing(1);

    expect(result).toBeInstanceOf(Error);
    expect(stopTabTracing).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("returns an error and stops nothing when the tab is a child of the traced tab", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab, childTab]);

    const result = await stopTracing(2);

    expect(result).toBeInstanceOf(Error);
    expect(stopTabTracing).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("stops the child tabs before the parent tab", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab, childTab]);

    const result = await stopTracing(1);

    expect(result).toBeUndefined();
    expect(vi.mocked(stopTabTracing).mock.calls).toEqual([[2], [1]]);
    expect(savedEventTypes()).toEqual(["TracingStopped"]);
  });

  it("stops the parent tab even when a child tab cannot be stopped", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab, childTab]);
    vi.mocked(stopTabTracing).mockResolvedValueOnce(new Error("error"));

    const result = await stopTracing(1);

    expect(result).toBeUndefined();
    expect(vi.mocked(stopTabTracing).mock.calls).toEqual([[2], [1]]);
    expect(savedEventTypes()).toEqual(["TracingStopped"]);
    expect(console.warn).toHaveBeenCalled();
  });

  it("stops the other child tabs when one child tab cannot be stopped", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab, childTab, secondChildTab]);
    vi.mocked(stopTabTracing).mockResolvedValueOnce(new Error("error"));

    const result = await stopTracing(1);

    expect(result).toBeUndefined();
    expect(vi.mocked(stopTabTracing).mock.calls).toEqual([[2], [3], [1]]);
    expect(savedEventTypes()).toEqual(["TracingStopped"]);
  });

  it("stops the child tabs it found even when the record cannot be read again", async () => {
    vi.mocked(getRecordedTabTracings)
      .mockResolvedValueOnce([parentTab, childTab])
      .mockResolvedValue(new Error("error"));

    const result = await stopTracing(1);

    expect(result).toBeUndefined();
    expect(vi.mocked(stopTabTracing).mock.calls).toEqual([[2], [1]]);
  });

  it("returns the error and stops nothing when the traced tabs cannot be read", async () => {
    const error = new Error("error");
    vi.mocked(getRecordedTabTracings).mockResolvedValue(error);

    const result = await stopTracing(1);

    expect(result).toBe(error);
    expect(stopTabTracing).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("saves nothing when tab tracing cannot be stopped", async () => {
    const error = new Error("error");
    vi.mocked(stopTabTracing).mockResolvedValue(error);

    const result = await stopTracing(1);

    expect(result).toBe(error);
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("returns an error when the event cannot be saved", async () => {
    const error = new Error("error");
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(error);

    const result = await stopTracing(1);

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).cause).toBe(error);
  });
});

describe("registerTracingTerminatedHandler", () => {
  it("stops tracing and reports it when tab tracing stops", async () => {
    const onTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTracingTerminated);

    await handler(1, undefined);

    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "TracingStopped" }),
    );
    expect(onTracingTerminated).toHaveBeenCalledExactlyOnceWith(1);
    expect(vi.mocked(saveTracingLifecycleEvent).mock.invocationCallOrder[0]).toBeLessThan(
      onTracingTerminated.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("reports the stop even when the event cannot be saved", async () => {
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(new Error("error"));
    const onTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTracingTerminated);

    await handler(1, undefined);

    expect(onTracingTerminated).toHaveBeenCalledExactlyOnceWith(1);
    expect(console.warn).toHaveBeenCalled();
  });

  it("only stops the child tabs when the parent tab ends", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([childTab, secondChildTab]);
    const onTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTracingTerminated);

    await handler(1, undefined);

    expect(vi.mocked(stopTabTracing).mock.calls).toEqual([[2], [3]]);
    expect(savedEventTypes()).toEqual(["TracingStopped"]);
    expect(onTracingTerminated).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("stops the other child tabs when one child tab cannot be stopped", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([childTab, secondChildTab]);
    vi.mocked(stopTabTracing).mockResolvedValueOnce(new Error("error"));
    const onTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTracingTerminated);

    await handler(1, undefined);

    expect(vi.mocked(stopTabTracing).mock.calls).toEqual([[2], [3]]);
    expect(savedEventTypes()).toEqual(["TracingStopped"]);
    expect(onTracingTerminated).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("neither stops the tracing nor reports it when a child tab ends", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab]);
    const onTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTracingTerminated);

    await handler(2, 1);

    expect(stopTabTracing).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
    expect(onTracingTerminated).not.toHaveBeenCalled();
  });
});

describe("traceOrReleaseCreatedTab", () => {
  it("starts tab tracing for a tab that the parent tab opened", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab]);
    vi.mocked(getTracedTabIds).mockResolvedValue([1]);

    const result = await traceOrReleaseCreatedTab(2, 1);

    expect(result).toBeUndefined();
    expect(startTabTracing).toHaveBeenCalledExactlyOnceWith(2, 1);
  });

  it("ignores a tab that a child tab opened", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab, childTab]);

    const result = await traceOrReleaseCreatedTab(3, 2);

    expect(result).toBeUndefined();
    expect(startTabTracing).not.toHaveBeenCalled();
  });

  it("ignores a tab that an untraced tab opened", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab]);

    const result = await traceOrReleaseCreatedTab(3, 9);

    expect(result).toBeUndefined();
    expect(startTabTracing).not.toHaveBeenCalled();
  });

  it("ignores a tab that is already recorded", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab, childTab]);

    const result = await traceOrReleaseCreatedTab(2, 1);

    expect(result).toBeUndefined();
    expect(startTabTracing).not.toHaveBeenCalled();
  });

  it("ignores every tab when no tab is traced", async () => {
    const result = await traceOrReleaseCreatedTab(2, 1);

    expect(result).toBeUndefined();
    expect(startTabTracing).not.toHaveBeenCalled();
  });

  it("returns the error when the tab tracing cannot be started", async () => {
    const error = new Error("error");
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab]);
    vi.mocked(getTracedTabIds).mockResolvedValue([1]);
    vi.mocked(startTabTracing).mockResolvedValue(error);

    expect(await traceOrReleaseCreatedTab(2, 1)).toBe(error);
  });

  it("returns the error and releases a predicted attach when the traced tabs cannot be read", async () => {
    const error = new Error("error");
    vi.mocked(getRecordedTabTracings).mockResolvedValue(error);

    expect(await traceOrReleaseCreatedTab(2, 1)).toBe(error);
    expect(startTabTracing).not.toHaveBeenCalled();
    expect(detach).toHaveBeenCalledExactlyOnceWith({ tabId: 2 });
  });

  it("ignores a tab that the parent tab opened after its debugger went away unrecorded", async () => {
    // The parent tab's start is recorded, but Chrome detached its debugger and the stop was lost.
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab]);
    vi.mocked(getTracedTabIds).mockResolvedValue([]);

    const result = await traceOrReleaseCreatedTab(2, 1);

    expect(result).toBeUndefined();
    expect(startTabTracing).not.toHaveBeenCalled();
    expect(detach).toHaveBeenCalledExactlyOnceWith({ tabId: 2 });
  });

  it("returns the error and releases a predicted attach when the debugging state cannot be read", async () => {
    const error = new Error("error");
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab]);
    vi.mocked(getTracedTabIds).mockResolvedValue(error);

    expect(await traceOrReleaseCreatedTab(2, 1)).toBe(error);
    expect(startTabTracing).not.toHaveBeenCalled();
    expect(detach).toHaveBeenCalledExactlyOnceWith({ tabId: 2 });
  });
});

describe("releaseIfStillNotToCapture", () => {
  it("keeps a tab that has become traced", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([parentTab, childTab]);

    expect(await releaseIfStillNotToCapture(2)).toBeUndefined();
    expect(detach).not.toHaveBeenCalled();
  });
});
