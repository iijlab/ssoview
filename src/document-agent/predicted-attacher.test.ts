/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  findMaxTabId,
  registerMaxTabIdChangedHandler,
} from "@/core/tracing/max-tab-id-repository.ts";
import { registerPredictedAttachHandlers } from "./predicted-attacher.ts";

vi.mock("@/core/tracing/max-tab-id-repository.ts", () => ({
  findMaxTabId: vi.fn(),
  registerMaxTabIdChangedHandler: vi.fn(),
}));

type DebuggerListener = (source: chrome.debugger.Debuggee, method: string, params?: object) => void;

let debuggerListeners: DebuggerListener[];
const attach = vi.fn();
const sendCommand = vi.fn();

beforeEach(() => {
  debuggerListeners = [];
  vi.mocked(findMaxTabId).mockReset().mockResolvedValue(7);
  vi.mocked(registerMaxTabIdChangedHandler).mockReset();
  attach.mockReset().mockRejectedValue(new Error("No tab with given id"));
  sendCommand.mockReset().mockRejectedValue(new Error("No tab with given id"));
  vi.stubGlobal("chrome", {
    debugger: {
      attach,
      sendCommand,
      onEvent: { addListener: (l: DebuggerListener) => debuggerListeners.push(l) },
    },
  });
});

async function register(): Promise<void> {
  registerPredictedAttachHandlers();
  await settleInitialRead();
}

function settleInitialRead(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function changeMaxTabId(maxTabId: number) {
  for (const [onMaxTabIdChanged] of vi.mocked(registerMaxTabIdChangedHandler).mock.calls) {
    onMaxTabIdChanged(maxTabId);
  }
}

function emit(method: string) {
  for (const listener of debuggerListeners) {
    listener({ tabId: 7 }, method, {});
  }
}

function idsFrom(first: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => first + i);
}

const fetchEnable = ["Fetch.enable", { patterns: [{ resourceType: "Document" }] }];
const networkEnable = ["Network.enable"];

describe("registerPredictedAttachHandlers", () => {
  it("attaches to the next 16 IDs after the recorded max tab ID, without waiting", async () => {
    await register();

    emit("Page.windowOpen");

    const predictedTabIds = idsFrom(8, 16);
    expect(attach.mock.calls).toEqual(predictedTabIds.map((tabId) => [{ tabId }, "1.3"]));
    expect(sendCommand.mock.calls).toEqual(
      predictedTabIds.flatMap((tabId) => [
        [{ tabId }, ...fetchEnable],
        [{ tabId }, ...networkEnable],
      ]),
    );
    expect(attach.mock.invocationCallOrder[0]).toBeLessThan(
      sendCommand.mock.invocationCallOrder[0] ?? 0,
    );
    expect(sendCommand.mock.invocationCallOrder[0]).toBeLessThan(
      attach.mock.invocationCallOrder[1] ?? 0,
    );
  });

  it("follows the max tab ID as the service worker updates it", async () => {
    await register();

    changeMaxTabId(20);
    emit("Page.windowOpen");

    expect(attach.mock.calls.map(([target]) => target.tabId)).toEqual(idsFrom(21, 16));
  });

  it("keeps a larger update that arrives before the initial read", async () => {
    registerPredictedAttachHandlers();
    changeMaxTabId(20);
    await settleInitialRead();

    emit("Page.windowOpen");

    expect(attach.mock.calls.map(([target]) => target.tabId)).toEqual(idsFrom(21, 16));
  });

  it("attaches to nothing until the max tab ID is known", async () => {
    vi.mocked(findMaxTabId).mockResolvedValue(undefined);
    await register();

    emit("Page.windowOpen");

    expect(attach).not.toHaveBeenCalled();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("ignores other debugger events", async () => {
    await register();

    emit("Page.frameNavigated");
    emit("Fetch.requestPaused");

    expect(attach).not.toHaveBeenCalled();
    expect(sendCommand).not.toHaveBeenCalled();
  });
});
