/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveTracingLifecycleEvent } from "@/core/tracing/tracing-event-repository.ts";
import { getRecordedTabTracings } from "@/core/tracing/tracing-state-query.ts";
import {
  registerDebuggingTerminatedHandler,
  startChildTabDebugging,
  startDebugging,
  stopDebugging,
} from "@/service-worker/debugging-controller.ts";
import {
  registerTabTracingTerminatedHandler,
  startTabTracing,
  stopTabTracing,
} from "./tab-tracing-controller.ts";

vi.mock("@/core/tracing/tracing-event-repository.ts", () => ({
  saveTracingLifecycleEvent: vi.fn(),
}));

vi.mock("@/core/tracing/tracing-state-query.ts", () => ({
  getRecordedTabTracings: vi.fn(),
}));

vi.mock("@/service-worker/debugging-controller.ts", () => ({
  registerDebuggingTerminatedHandler: vi.fn(),
  startChildTabDebugging: vi.fn(),
  startDebugging: vi.fn(),
  stopDebugging: vi.fn(),
}));

type DebuggingTerminatedHandler = (tabId: number) => Promise<void>;
type TabTracingTerminatedHandler = (
  tabId: number,
  openerTabId: number | undefined,
) => Promise<void>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "warn");
  vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(undefined);
  vi.mocked(getRecordedTabTracings).mockResolvedValue([{ tabId: 1, openerTabId: undefined }]);
  vi.mocked(startDebugging).mockResolvedValue(undefined);
  vi.mocked(startChildTabDebugging).mockResolvedValue(undefined);
  vi.mocked(stopDebugging).mockResolvedValue(undefined);
});

function registerAndGetHandler(
  onTabTracingTerminated: TabTracingTerminatedHandler,
): DebuggingTerminatedHandler {
  registerTabTracingTerminatedHandler(onTabTracingTerminated);
  const handler = vi.mocked(registerDebuggingTerminatedHandler).mock.calls[0]?.[0];
  if (handler === undefined) {
    throw new Error("No debugging terminated handler is registered");
  }
  return handler as DebuggingTerminatedHandler;
}

function savedEventTypes(): string[] {
  return vi.mocked(saveTracingLifecycleEvent).mock.calls.map(([event]) => event.type);
}

describe("startTabTracing", () => {
  it("saves a TabTracingStarted event before starting debugging", async () => {
    const result = await startTabTracing(1);

    expect(result).toBeUndefined();
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "TabTracingStarted", tabId: 1 }),
    );
    expect(startDebugging).toHaveBeenCalledExactlyOnceWith(1);
    expect(vi.mocked(saveTracingLifecycleEvent).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(startDebugging).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("starts debugging a child tab with its opener", async () => {
    const result = await startTabTracing(2, 1);

    expect(result).toBeUndefined();
    expect(startChildTabDebugging).toHaveBeenCalledExactlyOnceWith(2);
    expect(startDebugging).not.toHaveBeenCalled();
  });

  it("closes tab tracing and returns the error when debugging cannot be started", async () => {
    const error = new Error("error");
    vi.mocked(startDebugging).mockResolvedValue(error);

    const result = await startTabTracing(1);

    expect(result).toBe(error);
    expect(savedEventTypes()).toEqual(["TabTracingStarted", "TabTracingStopped"]);
    expect(saveTracingLifecycleEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "TabTracingStopped", tabId: 1 }),
    );
  });

  it("does not start debugging when the event cannot be saved", async () => {
    const error = new Error("error");
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(error);

    const result = await startTabTracing(1);

    expect(result).toBe(error);
    expect(startDebugging).not.toHaveBeenCalled();
  });
});

describe("stopTabTracing", () => {
  it("saves a TabTracingStopped event after stopping debugging", async () => {
    const result = await stopTabTracing(1);

    expect(result).toBeUndefined();
    expect(stopDebugging).toHaveBeenCalledExactlyOnceWith(1);
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "TabTracingStopped", tabId: 1 }),
    );
    expect(vi.mocked(stopDebugging).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(saveTracingLifecycleEvent).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("saves nothing when debugging cannot be stopped", async () => {
    const error = new Error("error");
    vi.mocked(stopDebugging).mockResolvedValue(error);

    const result = await stopTabTracing(1);

    expect(result).toBe(error);
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("returns an error when the event cannot be saved", async () => {
    const error = new Error("error");
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(error);

    const result = await stopTabTracing(1);

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).cause).toBe(error);
  });
});

describe("registerTabTracingTerminatedHandler", () => {
  it("passes the opener tab to the handler when a child tab ends", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([{ tabId: 2, openerTabId: 1 }]);
    const onTabTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTabTracingTerminated);

    await handler(2);

    expect(savedEventTypes()).toEqual(["TabTracingStopped"]);
    expect(onTabTracingTerminated).toHaveBeenCalledExactlyOnceWith(2, 1);
  });

  it("stops tab tracing and reports it when Chrome detaches the debugger", async () => {
    const onTabTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTabTracingTerminated);

    await handler(1);

    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "TabTracingStopped", tabId: 1 }),
    );
    expect(onTabTracingTerminated).toHaveBeenCalledExactlyOnceWith(1, undefined);
    expect(startDebugging).not.toHaveBeenCalled();
  });

  it("does nothing when the tab tracing has already stopped", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue([]);
    const onTabTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTabTracingTerminated);

    await handler(1);

    expect(startDebugging).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
    expect(onTabTracingTerminated).not.toHaveBeenCalled();
  });

  it("stops tab tracing when the traced tabs cannot be read", async () => {
    vi.mocked(getRecordedTabTracings).mockResolvedValue(new Error("error"));
    const onTabTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTabTracingTerminated);

    await handler(1);

    expect(startDebugging).not.toHaveBeenCalled();
    expect(savedEventTypes()).toEqual(["TabTracingStopped"]);
    expect(onTabTracingTerminated).toHaveBeenCalledExactlyOnceWith(1, undefined);
    expect(console.warn).toHaveBeenCalled();
  });

  it("reports the stop even when the event cannot be saved", async () => {
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(new Error("error"));
    const onTabTracingTerminated = vi.fn();
    const handler = registerAndGetHandler(onTabTracingTerminated);

    await handler(1);

    expect(onTabTracingTerminated).toHaveBeenCalledExactlyOnceWith(1, undefined);
    expect(console.warn).toHaveBeenCalled();
  });
});
