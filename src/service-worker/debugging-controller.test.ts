/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveTracingLifecycleEvent } from "@/core/tracing/tracing-event-repository.ts";
import {
  registerDebuggingTerminatedHandler,
  startDebugging,
  stopDebugging,
} from "./debugging-controller.ts";

vi.mock("@/core/tracing/tracing-event-repository.ts", () => ({
  saveTracingLifecycleEvent: vi.fn(),
}));

//
// Helpers
//

type DebuggerDetachListener = (source: chrome.debugger.Debuggee, reason: string) => void;

const detachListeners: DebuggerDetachListener[] = [];
const sendCommand = vi.fn();
const getTargets = vi.fn();
const attach = vi.fn();
const detach = vi.fn();

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  detachListeners.length = 0;
  sendCommand.mockReset();
  getTargets.mockReset().mockResolvedValue([]);
  attach.mockReset();
  detach.mockReset();
  vi.mocked(saveTracingLifecycleEvent).mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("chrome", {
    debugger: {
      onDetach: {
        addListener: (listener: DebuggerDetachListener) => detachListeners.push(listener),
      },
      sendCommand,
      getTargets,
      attach,
      detach,
    },
  });
});

function fireDebuggerDetach(source: chrome.debugger.Debuggee, reason: string): void {
  const listener = detachListeners[0];
  if (listener === undefined) {
    throw new Error("No debugger detach listener is registered");
  }

  listener(source, reason);
}

//
// Tests
//

describe("registerDebuggingTerminatedHandler", () => {
  it.each(["canceled_by_user", "target_closed"])(
    "saves a DebuggingStopped event with the reason %s and calls the handler",
    async (reason) => {
      const onDebuggingTerminated = vi.fn();
      registerDebuggingTerminatedHandler(onDebuggingTerminated);

      fireDebuggerDetach({ tabId: 1 }, reason);

      await vi.waitFor(() => expect(onDebuggingTerminated).toHaveBeenCalledExactlyOnceWith(1));
      expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          type: "DebuggingStopped",
          tabId: 1,
          detachedBy: "chrome",
          detachReason: reason,
        }),
      );
    },
  );

  it("calls the handler even when the event cannot be saved", async () => {
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(new Error("error"));
    const onDebuggingTerminated = vi.fn();
    registerDebuggingTerminatedHandler(onDebuggingTerminated);

    fireDebuggerDetach({ tabId: 1 }, "target_closed");

    await vi.waitFor(() => expect(onDebuggingTerminated).toHaveBeenCalledExactlyOnceWith(1));
    expect(console.warn).toHaveBeenCalled();
  });

  it("ignores a detach without a tab ID", async () => {
    const onDebuggingTerminated = vi.fn();
    registerDebuggingTerminatedHandler(onDebuggingTerminated);

    fireDebuggerDetach({ targetId: "x" }, "target_closed");

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onDebuggingTerminated).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });
});

describe("startDebugging", () => {
  it("saves a DebuggingStarted event after attaching and enabling Fetch", async () => {
    const result = await startDebugging(1);

    expect(result).toBeUndefined();
    expect(attach).toHaveBeenCalledExactlyOnceWith({ tabId: 1 }, "1.3");
    expect(sendCommand).toHaveBeenCalledExactlyOnceWith(
      { tabId: 1 },
      "Fetch.enable",
      expect.anything(),
    );
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "DebuggingStarted", tabId: 1 }),
    );
  });

  it("saves nothing when attaching fails", async () => {
    attach.mockRejectedValue(new Error("Cannot attach to this target"));

    const result = await startDebugging(1);

    expect(result).toBeInstanceOf(Error);
    expect(sendCommand).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("detaches and saves nothing when Fetch cannot be enabled", async () => {
    sendCommand.mockRejectedValue(new Error("Debugger is not attached to the tab"));

    const result = await startDebugging(1);

    expect(result).toBeInstanceOf(Error);
    expect(detach).toHaveBeenCalledExactlyOnceWith({ tabId: 1 });
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("detaches and returns the error when the event cannot be saved", async () => {
    const error = new Error("error");
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(error);

    const result = await startDebugging(1);

    expect(result).toBe(error);
    expect(detach).toHaveBeenCalledExactlyOnceWith({ tabId: 1 });
  });
});

describe("stopDebugging", () => {
  beforeEach(() => {
    getTargets.mockResolvedValue([{ tabId: 1, attached: true }]);
  });

  it("saves a DebuggingStopped event by self after detaching", async () => {
    const result = await stopDebugging(1);

    expect(result).toBeUndefined();
    expect(detach).toHaveBeenCalledExactlyOnceWith({ tabId: 1 });
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "DebuggingStopped", tabId: 1, detachedBy: "self" }),
    );
    expect(vi.mocked(saveTracingLifecycleEvent).mock.calls[0]?.[0]).not.toHaveProperty(
      "detachReason",
    );
  });

  it("saves nothing when detaching fails", async () => {
    detach.mockRejectedValue(new Error("Debugger is not attached to the tab"));

    const result = await stopDebugging(1);

    expect(result).toBeInstanceOf(Error);
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("does nothing when Chrome has already detached the debugger", async () => {
    getTargets.mockResolvedValue([]);

    const result = await stopDebugging(1);

    expect(result).toBeUndefined();
    expect(detach).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("returns an error when the debugger targets cannot be read", async () => {
    const error = new Error("error");
    getTargets.mockRejectedValue(error);

    const result = await stopDebugging(1);

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).cause).toBe(error);
    expect(detach).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("returns an error when the event cannot be saved after detaching", async () => {
    const error = new Error("error");
    vi.mocked(saveTracingLifecycleEvent).mockResolvedValue(error);

    const result = await stopDebugging(1);

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).cause).toBe(error);
    expect(detach).toHaveBeenCalledOnce();
  });
});
