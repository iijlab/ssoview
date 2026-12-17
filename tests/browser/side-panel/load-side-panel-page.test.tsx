/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { loadSidePanelPage } from "@/side-panel/load-side-panel-page.tsx";

import { beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { getActiveTabId } from "@/common/utils/chrome-tabs.ts";

vi.mock("@/common/utils/chrome-tabs.ts", () => ({
  getActiveTabId: vi.fn(),
}));

// SidePanel has its own tests. Here, only check that it is given the tab.
vi.mock("@/side-panel/SidePanel.tsx", () => ({
  SidePanel: ({ tabId }: { tabId: number }) => <div>SidePanel of {tabId}</div>,
}));

beforeEach(() => {
  vi.mocked(getActiveTabId).mockReset();
});

const renderPage = async () => {
  render(await loadSidePanelPage());
};

describe("loadSidePanelPage", () => {
  test("SidePanel for the active tab", async () => {
    vi.mocked(getActiveTabId).mockResolvedValueOnce(1234);
    await renderPage();
    expect(screen.getByText("SidePanel of 1234")).toBeTruthy();
  });

  test("Error page: getActiveTabId returns an Error", async () => {
    const err = new Error("Active tab not found");
    vi.mocked(getActiveTabId).mockResolvedValueOnce(err);
    const consoleErrorMock = vi.spyOn(console, "error");
    await renderPage();
    expect(screen.getByRole("heading").textContent).toBe("Internal Error");
    expect(screen.getByText("Failed to get active tabId: Active tab not found")).toBeTruthy();
    expect(consoleErrorMock).toHaveBeenCalledWith("Failed to get active tabId:", err);
  });

  test("Error page: getActiveTabId throws", async () => {
    vi.mocked(getActiveTabId).mockRejectedValueOnce(new Error("TEST: query failed"));
    await renderPage();
    expect(screen.getByText("Failed to get active tabId: TEST: query failed")).toBeTruthy();
  });

  test("Error page: getActiveTabId throws a value that is not an Error", async () => {
    vi.mocked(getActiveTabId).mockRejectedValueOnce("TEST: not an Error");
    const consoleErrorMock = vi.spyOn(console, "error");
    await renderPage();
    // The value is kept as the cause, to be seen in the log
    expect(consoleErrorMock).toHaveBeenCalledWith(
      "Failed to get active tabId:",
      expect.objectContaining({ message: "Unexpected error", cause: "TEST: not an Error" }),
    );
    expect(
      screen.getByText("Failed to get active tabId: Unexpected error: TEST: not an Error"),
    ).toBeTruthy();
  });

  test("Error page: an Error without a message", async () => {
    vi.mocked(getActiveTabId).mockResolvedValueOnce(new Error());
    await renderPage();
    expect(screen.getByText("Failed to get active tabId")).toBeTruthy();
  });
});
