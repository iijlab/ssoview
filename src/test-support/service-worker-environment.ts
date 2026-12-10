/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { expect, onTestFinished, vi } from "vitest";
import { installFakeChrome } from "@/test-support/fake-chrome.ts";

// Installs the fake Chrome API and watches the console for an integration test of the service
// worker. When the test finishes, or when finish is called, it waits for the tracked work, fails
// on any warning or error log the test has not taken, and removes the fake.
export function installServiceWorkerEnvironment() {
  const fake = installFakeChrome();
  const warn = vi.spyOn(console, "warn");
  const error = vi.spyOn(console, "error");
  const tracked: Promise<unknown>[] = [];
  let finished = false;

  const waitForTracked = async () => {
    await Promise.all(tracked);
  };

  // A test that sets up the environment more than once calls finish before each new set-up.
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
    // Work the service worker does not await, such as the reads of a notification subscriber.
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
