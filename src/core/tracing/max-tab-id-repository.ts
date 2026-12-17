/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import {
  getSessionStorageItems,
  registerSessionStorageChangedHandler,
  setSessionStorageItem,
} from "@/shared/chrome-storage.ts";

const maxTabIdKey = JSON.stringify({ kind: "maxTabId" });

export async function saveMaxTabId(maxTabId: number): Promise<void | Error> {
  return await setSessionStorageItem(maxTabIdKey, maxTabId);
}

export async function findMaxTabId(): Promise<number | undefined | Error> {
  const items = await getSessionStorageItems([maxTabIdKey]);
  if (items instanceof Error) {
    return items;
  }
  const maxTabId = items[maxTabIdKey];
  return typeof maxTabId === "number" ? maxTabId : undefined;
}

export function registerMaxTabIdChangedHandler(onChanged: (maxTabId: number) => void): void {
  registerSessionStorageChangedHandler((changes) => {
    const maxTabId = changes[maxTabIdKey]?.newValue;
    if (typeof maxTabId === "number") {
      onChanged(maxTabId);
    }
  });
}
