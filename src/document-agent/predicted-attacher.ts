/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import {
  findMaxTabId,
  registerMaxTabIdChangedHandler,
} from "@/core/tracing/max-tab-id-repository.ts";
import { debuggerProtocolVersion, documentRequestPatterns } from "@/shared/chrome-debugger.ts";

// Tabs, windows and other things Chrome does not show to extensions draw their IDs from one
// sequence, so the child tab may skip several IDs.
const predictedTabIdCount = 16;

/**
 * Attaches to the tab IDs that a child tab is predicted to get, when a traced parent tab is about
 * to open one.
 */
export function registerPredictedAttachHandlers(): void {
  let maxTabId: number | undefined;
  const observeMaxTabId = (id: number) => {
    if (maxTabId === undefined || maxTabId < id) {
      maxTabId = id;
    }
  };

  registerMaxTabIdChangedHandler(observeMaxTabId);
  findMaxTabId().then((id) => {
    if (id instanceof Error) {
      console.warn("Failed to find the max tab ID:", { error: id });
    } else if (id !== undefined) {
      observeMaxTabId(id);
    }
  });

  chrome.debugger.onEvent.addListener((_parentTab, method) => {
    if (method !== "Page.windowOpen" || maxTabId === undefined) {
      return;
    }
    for (let tabId = maxTabId + 1; tabId <= maxTabId + predictedTabIdCount; tabId++) {
      tryAttachEarly(tabId);
    }
  });
}

// The child tab starts its first navigation a few milliseconds after it is created. The commands
// are sent without waiting for the attach, so that all reach the browser before the navigation.
function tryAttachEarly(tabId: number): void {
  chrome.debugger.attach({ tabId }, debuggerProtocolVersion).catch(() => {});
  chrome.debugger
    .sendCommand({ tabId }, "Fetch.enable", { patterns: documentRequestPatterns })
    .catch(() => {});
  chrome.debugger.sendCommand({ tabId }, "Network.enable").catch(() => {});
}
