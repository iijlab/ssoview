/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { findMaxTabId, saveMaxTabId } from "@/core/tracing/max-tab-id-repository.ts";

// Without a filter, the windows API reports only normal and popup windows.
const windowTypes: `${chrome.windows.WindowType}`[] = ["normal", "popup", "devtools"];

/**
 * Records the largest tab or window ID seen, for the predicted attach. A closed tab no longer
 * shows in the tabs API, so its ID is seen only when it is created.
 */
export function registerMaxTabIdRecorder(): void {
  let pendingRecord = Promise.resolve();
  const record = (ids: (number | undefined)[]) => {
    pendingRecord = pendingRecord.then(() => raiseMaxTabId(ids));
  };

  chrome.tabs.onCreated.addListener((tab) => record([tab.id]));
  chrome.tabs.onReplaced.addListener((addedTabId) => record([addedTabId]));
  chrome.windows.onCreated.addListener((window) => record([window.id]), { windowTypes });
  chrome.tabs.query({}).then(
    (tabs) => record(tabs.map((tab) => tab.id)),
    (err) => console.warn("Failed to query tabs:", { error: err }),
  );
  chrome.windows.getAll({ windowTypes }).then(
    (windows) => record(windows.map((window) => window.id)),
    (err) => console.warn("Failed to get windows:", { error: err }),
  );
}

async function raiseMaxTabId(ids: (number | undefined)[]): Promise<void> {
  const seenIds = ids.filter((id) => id !== undefined);
  if (seenIds.length === 0) {
    return;
  }

  const maxTabId = await findMaxTabId();
  if (maxTabId instanceof Error) {
    console.warn("Failed to find the max tab ID:", { error: maxTabId });
    return;
  }
  const seenMaxTabId = Math.max(...seenIds);
  if (maxTabId !== undefined && seenMaxTabId <= maxTabId) {
    return;
  }

  const saveError = await saveMaxTabId(seenMaxTabId);
  if (saveError) {
    console.warn("Failed to save the max tab ID:", { error: saveError });
  }
}
