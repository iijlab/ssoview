/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

export async function getActiveTabId(): Promise<number | Error> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab?.id ?? new Error("Active tab not found");
}

export async function getOpenerTabId(tabId: number): Promise<number | undefined | Error> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab.openerTabId;
  } catch (err) {
    return new Error("Failed to get the tab", { cause: err });
  }
}
