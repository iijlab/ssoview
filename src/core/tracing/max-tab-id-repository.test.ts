/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSessionStorageItems,
  registerSessionStorageChangedHandler,
  setSessionStorageItem,
} from "@/shared/chrome-storage.ts";
import {
  findMaxTabId,
  registerMaxTabIdChangedHandler,
  saveMaxTabId,
} from "./max-tab-id-repository.ts";

vi.mock("@/shared/chrome-storage.ts", () => ({
  getSessionStorageItems: vi.fn(),
  registerSessionStorageChangedHandler: vi.fn(),
  setSessionStorageItem: vi.fn(),
}));

let storage: Map<string, unknown>;

beforeEach(() => {
  vi.resetAllMocks();
  storage = new Map();
  vi.mocked(setSessionStorageItem).mockImplementation(async (key, value) => {
    storage.set(key, value);
  });
  vi.mocked(getSessionStorageItems).mockImplementation(async (keys) =>
    Object.fromEntries(keys.filter((k) => storage.has(k)).map((k) => [k, storage.get(k)])),
  );
});

describe("max tab ID", () => {
  it("is found as saved, and undefined before any save", async () => {
    expect(await findMaxTabId()).toBeUndefined();

    await saveMaxTabId(42);

    expect(await findMaxTabId()).toBe(42);
  });

  it("is passed to the handler when it changes, and other changes are ignored", async () => {
    const onMaxTabIdChanged = vi.fn();
    registerMaxTabIdChangedHandler(onMaxTabIdChanged);
    const onChanged = vi.mocked(registerSessionStorageChangedHandler).mock.calls[0]?.[0];
    await saveMaxTabId(42);
    const key = [...storage.keys()][0] ?? "";

    onChanged?.({ '{"kind":"event"}': { newValue: {} } });
    onChanged?.({ [key]: { oldValue: 41, newValue: 42 } });

    expect(onMaxTabIdChanged).toHaveBeenCalledExactlyOnceWith(42);
  });
});
