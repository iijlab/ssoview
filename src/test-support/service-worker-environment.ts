/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { expect, onTestFinished, vi } from "vitest";
import { installFakeChrome } from "@/test-support/fake-chrome.ts";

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
