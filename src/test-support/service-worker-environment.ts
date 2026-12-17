/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { expect, onTestFinished, vi } from "vitest";
import { installFakeChrome } from "@/test-support/fake-chrome.ts";

declare function setImmediate(callback: () => void): unknown;

// Waits until the tracing controls that are queued, and the ones they queue, have finished.
// setImmediate, unlike setTimeout(0), is not delayed to 1 ms, which made the order tests slow.
export async function drainTracingControl() {
  const { runTracingControl } = await import("@/service-worker/tracing-control-serializer.ts");
  for (let i = 0; i < 2; i++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await runTracingControl(async () => {});
  }
}

export function installServiceWorkerEnvironment() {
  const fake = installFakeChrome();
  const warn = vi.spyOn(console, "warn");
  const error = vi.spyOn(console, "error");
  const tracked: Promise<unknown>[] = [];
  let finished = false;

  const waitForTracked = async () => {
    await Promise.all(tracked);
  };

  const finish = async () => {
    if (finished) {
      return;
    }
    finished = true;
    try {
      await waitForTracked();
      expect(warn.mock.calls).toEqual([]);
      expect(error.mock.calls).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      vi.resetModules();
    }
  };
  onTestFinished(finish);

  return {
    fake,
    track(work: Promise<unknown>) {
      tracked.push(work);
    },
    waitForTracked,
    takeWarnings() {
      const calls = [...warn.mock.calls];
      warn.mockClear();
      return calls;
    },
    finish,
  };
}
