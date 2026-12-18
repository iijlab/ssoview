/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { SaveButton } from "@/side-panel/session-card/SaveButton.tsx";

import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { chrome } from "@/tests/browser/lib/chrome.ts";
import { expectErrorNotification } from "@/tests/browser/lib/expect-error-notification.ts";

import { ErrorNotificationProvider } from "@/side-panel/error/ErrorNotificationProvider.tsx";
import { dumpSessionArchive } from "@/common/services/session-archiver.ts";

vi.mock("@/common/services/session-archiver.ts", () => ({
  dumpSessionArchive: vi.fn(async (): Promise<string | Error> => {
    if (errDumpSessionArchive instanceof Error) {
      return Promise.resolve(errDumpSessionArchive);
    }
    return Promise.resolve('{"sessionId": "test-dumpSessionArchive"}');
  }),
}));

beforeEach(() => {
  errDumpSessionArchive = undefined;
});

let errDumpSessionArchive: undefined | Error;

// @ts-expect-error "Ignore mismatches with mock types"
window.chrome = chrome;

const renderSaveButton = async (id: string) => {
  const tabId: number = 1234;
  const testId = "save-button";
  render(
    <SaveButton
      tabId={tabId}
      sx={{ paddingTop: 0, paddingBottom: 0, marginLeft: "0.2em", marginRight: "0.2em" }}
      size="medium"
      id={id}
      testId={testId}
    />,
    { wrapper: ErrorNotificationProvider },
  );
  // screen.debug();
  return {
    saveButton: (await screen.findByTestId(testId)) as HTMLButtonElement,
  };
};

describe("SaveButton", () => {
  test("Render", async () => {
    const { saveButton } = await renderSaveButton("5678");
    // assert
    expect(saveButton.name).toBe("save");
  });

  test("Click", async () => {
    const consoleInfoMock = vi.spyOn(console, "info");
    const user = userEvent.setup();
    const { saveButton } = await renderSaveButton("9012");
    // assert
    await user.click(saveButton);
    expect(consoleInfoMock).toHaveBeenLastCalledWith(
      expect.stringContaining("Click the Save button"),
    );
  });

  test("Click: save as HAR", async () => {
    const createSpy = vi.spyOn(URL, "createObjectURL");
    onTestFinished(() => createSpy.mockRestore());
    const user = userEvent.setup();
    const { saveButton } = await renderSaveButton("2345");
    await user.click(saveButton);
    // assert
    // The click handler awaits dumpSessionArchive before it downloads
    await vi.waitFor(() =>
      expect(chrome.downloads.download).toHaveBeenLastCalledWith(
        expect.objectContaining({ filename: "2345.har", saveAs: true }),
      ),
    );
    const blob = createSpy.mock.lastCall?.[0] as Blob | undefined;
    expect(blob?.type).toBe("application/har+json");
    // The content is saved as dumpSessionArchive returns it
    expect(await blob?.text()).toBe('{"sessionId": "test-dumpSessionArchive"}');
  });

  test("Click: failure: dumpSessionArchive", async () => {
    errDumpSessionArchive = new Error("TEST: dumpSessionArchive failed");
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { saveButton } = await renderSaveButton("3456");
    await user.click(saveButton);
    // assert
    expect(consoleErrorMock).toHaveBeenLastCalledWith(
      expect.stringContaining("Failed to dump session:"),
      expect.objectContaining(errDumpSessionArchive),
    );
    await expectErrorNotification("Failed to save.", "TEST: dumpSessionArchive failed");
  });

  test("Click: failure: chrome.downloads.download throws", async () => {
    const err = new Error("TEST: download failed");
    vi.mocked(chrome.downloads.download).mockRejectedValueOnce(err);
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    onTestFinished(() => revokeSpy.mockRestore());
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { saveButton } = await renderSaveButton("7890");
    await user.click(saveButton);
    // assert
    await expectErrorNotification("Failed to save.", "TEST: download failed");
    expect(consoleErrorMock).toHaveBeenLastCalledWith(
      expect.stringContaining("Failed to download:"),
      err,
    );
    // The object URL is released even though the download failed
    expect(revokeSpy).toHaveBeenCalledOnce();
  });

  test("Click: failure: dumpSessionArchive throws", async () => {
    vi.mocked(dumpSessionArchive).mockRejectedValueOnce(
      new Error("TEST: dumpSessionArchive threw"),
    );
    vi.mocked(chrome.downloads.download).mockClear();
    const user = userEvent.setup();
    const { saveButton } = await renderSaveButton("2468");
    await user.click(saveButton);
    // assert
    await expectErrorNotification("Failed to save.", "TEST: dumpSessionArchive threw");
    expect(chrome.downloads.download).not.toHaveBeenCalled();
  });
});
