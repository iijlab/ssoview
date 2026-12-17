/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { findMaxTabId, saveMaxTabId } from "@/core/tracing/max-tab-id-repository.ts";
import { registerMaxTabIdRecorder } from "./max-tab-id-recorder.ts";

vi.mock("@/core/tracing/max-tab-id-repository.ts", () => ({
  findMaxTabId: vi.fn(),
  saveMaxTabId: vi.fn(),
}));

let tabCreatedListeners: ((tab: { id?: number }) => void)[];
let tabReplacedListeners: ((addedTabId: number) => void)[];
let windowCreatedListeners: ((window: { id?: number }) => void)[];
let storedMaxTabId: number | undefined;

beforeEach(() => {
  tabCreatedListeners = [];
  tabReplacedListeners = [];
  windowCreatedListeners = [];
  storedMaxTabId = undefined;
  vi.mocked(findMaxTabId)
    .mockReset()
    .mockImplementation(async () => storedMaxTabId);
  vi.mocked(saveMaxTabId)
    .mockReset()
    .mockImplementation(async (maxTabId) => {
      storedMaxTabId = maxTabId;
    });
  vi.stubGlobal("chrome", {
    tabs: {
      query: async () => [{ id: 5 }, { id: 7 }],
      onCreated: {
        addListener: (l: (tab: { id?: number }) => void) => tabCreatedListeners.push(l),
      },
      onReplaced: { addListener: (l: (id: number) => void) => tabReplacedListeners.push(l) },
    },
    windows: {
      getAll: async () => [{ id: 6 }],
      onCreated: {
        addListener: (l: (window: { id?: number }) => void) => windowCreatedListeners.push(l),
      },
    },
  });
});

describe("registerMaxTabIdRecorder", () => {
  it("records the largest ID of the existing tabs and windows", async () => {
    registerMaxTabIdRecorder();

    await vi.waitFor(() => expect(storedMaxTabId).toBe(7));
  });

  it("raises the max tab ID with created tabs and windows and replacing tabs", async () => {
    registerMaxTabIdRecorder();
    await vi.waitFor(() => expect(storedMaxTabId).toBe(7));

    for (const listener of tabCreatedListeners) listener({ id: 12 });
    await vi.waitFor(() => expect(storedMaxTabId).toBe(12));
    for (const listener of windowCreatedListeners) listener({ id: 20 });
    await vi.waitFor(() => expect(storedMaxTabId).toBe(20));
    for (const listener of tabReplacedListeners) listener(30);
    await vi.waitFor(() => expect(storedMaxTabId).toBe(30));
  });

  it("does not lower the max tab ID", async () => {
    storedMaxTabId = 100;
    registerMaxTabIdRecorder();

    for (const listener of tabCreatedListeners) listener({ id: 12 });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(storedMaxTabId).toBe(100);
    expect(saveMaxTabId).not.toHaveBeenCalled();
  });

  it("does not lose a larger ID when IDs arrive together", async () => {
    registerMaxTabIdRecorder();

    for (const listener of tabCreatedListeners) listener({ id: 40 });
    for (const listener of tabCreatedListeners) listener({ id: 39 });

    await vi.waitFor(() => expect(saveMaxTabId).toHaveBeenCalledWith(40));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(storedMaxTabId).toBe(40);
  });
});
