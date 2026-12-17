/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveTracingLifecycleEvent } from "@/core/tracing/tracing-event-repository.ts";
import {
  registerDebuggingTerminatedHandler,
  startChildTabDebugging,
  startDebugging,
  stopDebugging,
} from "./debugging-controller.ts";

vi.mock("@/core/tracing/tracing-event-repository.ts", () => ({
  saveTracingLifecycleEvent: vi.fn(),
}));

type DebuggerDetachListener = (source: chrome.debugger.Debuggee, reason: string) => void;

const detachListeners: DebuggerDetachListener[] = [];
const sendCommand = vi.fn();
const getTargets = vi.fn();
const attach = vi.fn();
const detach = vi.fn();

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "warn");
  detachListeners.length = 0;
  sendCommand.mockReset().mockResolvedValue(undefined);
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
  it("saves a DebuggingStarted event after attaching and enabling Fetch and Page", async () => {
    const result = await startDebugging(1);

    expect(result).toBeUndefined();
    expect(attach).toHaveBeenCalledExactlyOnceWith({ tabId: 1 }, "1.3");
    expect(sendCommand.mock.calls).toEqual([
      [{ tabId: 1 }, "Fetch.enable", { patterns: [{ resourceType: "Document" }] }],
      [{ tabId: 1 }, "Page.enable"],
    ]);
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

describe("startChildTabDebugging", () => {
  const alreadyAttached = "Another debugger is already attached to the tab with id: 2.";

  it("attaches and enables Fetch and Network but not Page", async () => {
    const result = await startChildTabDebugging(2);

    expect(result).toBeUndefined();
    expect(attach).toHaveBeenCalledExactlyOnceWith({ tabId: 2 }, "1.3");
    expect(sendCommand.mock.calls).toEqual([
      [{ tabId: 2 }, "Fetch.enable", { patterns: [{ resourceType: "Document" }] }],
      [{ tabId: 2 }, "Network.enable"],
    ]);
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "DebuggingStarted", tabId: 2 }),
    );
  });

  it("does not wait for the answer to Network.enable, which Chrome can hold during a navigation", async () => {
    sendCommand.mockImplementation((_target: unknown, method: string) =>
      method === "Network.enable" ? new Promise(() => {}) : Promise.resolve(),
    );

    const result = await startChildTabDebugging(2);

    expect(result).toBeUndefined();
  });

  it("starts although Network cannot be enabled", async () => {
    sendCommand.mockImplementation(async (_target: unknown, method: string) => {
      if (method === "Network.enable") {
        throw new Error("error");
      }
    });

    const result = await startChildTabDebugging(2);

    expect(result).toBeUndefined();
    expect(detach).not.toHaveBeenCalled();
  });

  it("takes over the predicted attach without attaching again", async () => {
    getTargets.mockResolvedValue([{ tabId: 2, attached: true }]);

    const result = await startChildTabDebugging(2);

    expect(result).toBeUndefined();
    expect(attach).not.toHaveBeenCalled();
    expect(sendCommand.mock.calls).toEqual([
      [{ tabId: 2 }, "Fetch.enable", { patterns: [{ resourceType: "Document" }] }],
      [{ tabId: 2 }, "Network.enable"],
    ]);
    expect(detach).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "DebuggingStarted", tabId: 2 }),
    );
  });

  it("takes over the predicted attach that lands between the check and the attach", async () => {
    attach.mockRejectedValue(new Error(alreadyAttached));

    const result = await startChildTabDebugging(2);

    expect(result).toBeUndefined();
    expect(detach).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "DebuggingStarted", tabId: 2 }),
    );
  });

  it("fails without attaching or detaching when only another debugger is attached", async () => {
    getTargets.mockResolvedValue([{ tabId: 2, attached: true }]);
    sendCommand.mockRejectedValue(new Error("Debugger is not attached to the tab with id: 2."));

    const result = await startChildTabDebugging(2);

    expect(result).toEqual(new Error("Another debugger is attached"));
    expect(attach).not.toHaveBeenCalled();
    expect(detach).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("returns the attach error when the tab has closed", async () => {
    attach.mockRejectedValue(new Error("No tab with given id 2."));
    sendCommand.mockRejectedValue(new Error("No tab with given id 2."));

    const result = await startChildTabDebugging(2);

    expect(result).toEqual(
      expect.objectContaining({
        cause: expect.objectContaining({ message: "No tab with given id 2." }),
      }),
    );
    expect(detach).not.toHaveBeenCalled();
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
  });

  it("detaches when Fetch cannot be enabled after attaching", async () => {
    sendCommand.mockRejectedValue(new Error("error"));

    const result = await startChildTabDebugging(2);

    expect(result).toBeInstanceOf(Error);
    expect(detach).toHaveBeenCalledExactlyOnceWith({ tabId: 2 });
    expect(saveTracingLifecycleEvent).not.toHaveBeenCalled();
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
