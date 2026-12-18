/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { LoadButton } from "@/side-panel/session-panel/LoadButton.tsx";

import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, type MockInstance, onTestFinished, test, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import React, { useState } from "react";

import { chrome } from "@/tests/browser/lib/chrome.ts";
import { testSessionSummaries } from "@/tests/browser/lib/test-session-summaries.ts";
import { expectErrorNotification } from "@/tests/browser/lib/expect-error-notification.ts";

import type { SessionSummary } from "@/common/models/session-summary.ts";
import { SidePanelState } from "@/side-panel/side-panel-state.ts";
import { ErrorNotificationProvider } from "@/side-panel/error/ErrorNotificationProvider.tsx";
import { loadSessionArchive } from "@/common/services/session-archiver.ts";
import { getSessionSummaries } from "@/common/services/session-manager.ts";

vi.mock("@/common/services/session-archiver.ts", () => ({
  loadSessionArchive: vi.fn(async (_tabId: number, _har: string): Promise<string[] | Error> => {
    return Promise.resolve(testIds);
  }),
}));

vi.mock("@/common/services/session-manager.ts", () => ({
  getSessionSummaries: vi.fn(async (): Promise<SessionSummary[] | Error> => {
    return Promise.resolve(testSessions);
  }),
}));

beforeEach(() => {
  // Reset, not clear, so that a once-mock left by a failed test does not leak into the next
  vi.resetAllMocks();
  testIds = [
    "test-loadSessionArchive-00",
    "test-loadSessionArchive-01",
    "test-loadSessionArchive-02",
  ];
  testSessions = [];
});

// @ts-expect-error "Ignore mismatches with mock types"
window.chrome = chrome;

let testIds: string[] | Error = [];
let testSessions: SessionSummary[] | Error = [];

type SetPanelState = React.Dispatch<React.SetStateAction<SidePanelState>>;

const TestLoadButton = ({
  testId,
  onRender,
}: {
  testId: string;
  // Gives the test setPanelState, to change the state as the other buttons do
  onRender?: (setPanelState: SetPanelState) => void;
}) => {
  const tabId: number = 1234;
  const [panelState, setPanelState] = useState<SidePanelState>(SidePanelState.STOPPED);
  onRender?.(setPanelState);
  const [_sessionSummaries, setSessionSummaries] = useState<SessionSummary[]>([]);
  return (
    <LoadButton
      tabId={tabId}
      panelState={panelState}
      setPanelState={setPanelState}
      setSessionSummaries={setSessionSummaries}
      testId={testId}
    />
  );
};

// user.upload() returns before the async onChange handler finishes,
// so wait until the handler logs the updated sessions at its end.
const waitForSessionUpdated = (consoleDebugMock: MockInstance<typeof console.debug>) =>
  vi.waitFor(() =>
    expect(consoleDebugMock).toHaveBeenCalledWith(
      expect.stringMatching(/Session updated:/),
      expect.anything(),
    ),
  );

const renderLoadButton = async (testId: string) => {
  render(<TestLoadButton testId={testId} />, { wrapper: ErrorNotificationProvider });
  // screen.debug();
  return {
    loadButton: (await screen.findByLabelText("load")) as HTMLButtonElement,
    hideInput: (await screen.findByTestId(testId)) as HTMLInputElement,
  };
};

describe("LoadButton", () => {
  const testId = "load-file";

  test("Render", async () => {
    const { loadButton } = await renderLoadButton(testId);
    // assert
    expect(loadButton.innerText).toBe("LOAD");
    expect(loadButton.disabled).toBeFalsy();
  });

  test("Click LOAD", async () => {
    const consoleInfoMock = vi.spyOn(console, "info");
    const user = userEvent.setup();
    const { loadButton } = await renderLoadButton(testId);
    await user.click(loadButton);
    // assert
    expect(loadButton.disabled).toBeFalsy();
    expect(consoleInfoMock).toHaveBeenLastCalledWith(
      expect.stringMatching(/Click the Load button/),
    );
  });

  test("Cancel the file selection", async () => {
    const consoleInfoMock = vi.spyOn(console, "info");
    const { loadButton, hideInput } = await renderLoadButton(testId);
    hideInput.dispatchEvent(new Event("cancel", { bubbles: true }));
    // assert
    expect(consoleInfoMock).toHaveBeenLastCalledWith(
      expect.stringMatching(/Cancel the file selection/),
    );
    expect(loadButton.disabled).toBeFalsy();
  });

  test("Cancel the file selection: stop listening after unmount", async () => {
    const consoleInfoMock = vi.spyOn(console, "info");
    const { unmount } = render(<TestLoadButton testId={testId} />, {
      wrapper: ErrorNotificationProvider,
    });
    const hideInput = (await screen.findByTestId(testId)) as HTMLInputElement;
    unmount();
    hideInput.dispatchEvent(new Event("cancel", { bubbles: true }));
    // assert
    expect(consoleInfoMock).not.toHaveBeenCalledWith(
      expect.stringMatching(/Cancel the file selection/),
    );
  });

  // Makes the next loadSessionArchive wait until the returned function is called
  const holdLoadSessionArchive = () => {
    let finish: () => void = () => {};
    vi.mocked(loadSessionArchive).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(testIds);
        }),
    );
    return async () => {
      await vi.waitFor(() => expect(loadSessionArchive).toHaveBeenCalled());
      finish();
    };
  };

  const testFile = () => new File(['{"id": 123}'], "test0.har", { type: "application/json" });

  test("Loading: disable Load and show the progress until the list is updated", async () => {
    const consoleDebugMock = vi.spyOn(console, "debug");
    const user = userEvent.setup();
    const { loadButton, hideInput } = await renderLoadButton(testId);
    const finish = holdLoadSessionArchive();
    await user.upload(hideInput, testFile());
    // assert
    await vi.waitFor(() => expect(loadButton.disabled).toBeTruthy());
    expect(loadButton.getAttribute("aria-busy")).toBe("true");
    expect(within(loadButton).getByRole("progressbar")).toBeTruthy();
    await finish();
    await waitForSessionUpdated(consoleDebugMock);
    await vi.waitFor(() => expect(loadButton.disabled).toBeFalsy());
    expect(loadButton.getAttribute("aria-busy")).toBe("false");
    expect(within(loadButton).queryByRole("progressbar")).toBeNull();
  });

  test.each([
    {
      name: "loadSessionArchive returns an error",
      setup: () => vi.mocked(loadSessionArchive).mockResolvedValueOnce(new Error("TEST: load")),
    },
    {
      name: "loadSessionArchive throws",
      setup: () => vi.mocked(loadSessionArchive).mockRejectedValueOnce(new Error("TEST: load")),
    },
    {
      name: "getSessionSummaries returns an error",
      setup: () => vi.mocked(getSessionSummaries).mockResolvedValueOnce(new Error("TEST: list")),
    },
    {
      name: "getSessionSummaries throws",
      setup: () => vi.mocked(getSessionSummaries).mockRejectedValueOnce(new Error("TEST: list")),
    },
  ])("Loading: enable Load again when $name", async ({ setup }) => {
    const user = userEvent.setup();
    const { loadButton, hideInput } = await renderLoadButton(testId);
    setup();
    await user.upload(hideInput, testFile());
    await screen.findByRole("alertdialog");
    // assert
    await vi.waitFor(() => expect(loadButton.disabled).toBeFalsy());
    expect(within(loadButton).queryByRole("progressbar")).toBeNull();
  });

  test("Loading: keep a state set before the files are selected", async () => {
    const consoleDebugMock = vi.spyOn(console, "debug");
    const user = userEvent.setup();
    let setPanelState: SetPanelState = () => {};
    render(<TestLoadButton testId={testId} onRender={(set) => (setPanelState = set)} />, {
      wrapper: ErrorNotificationProvider,
    });
    const loadButton = (await screen.findByLabelText("load")) as HTMLButtonElement;
    const hideInput = (await screen.findByTestId(testId)) as HTMLInputElement;
    // A recording started while the file picker was open
    act(() => setPanelState(SidePanelState.RECORDING));
    await user.upload(hideInput, testFile());
    await waitForSessionUpdated(consoleDebugMock);
    // assert: still RECORDING, so Load stays disabled without the progress
    expect(loadButton.disabled).toBeTruthy();
    expect(within(loadButton).queryByRole("progressbar")).toBeNull();
  });

  test("Loading: keep a state set while loading", async () => {
    const consoleDebugMock = vi.spyOn(console, "debug");
    const user = userEvent.setup();
    let setPanelState: SetPanelState = () => {};
    render(<TestLoadButton testId={testId} onRender={(set) => (setPanelState = set)} />, {
      wrapper: ErrorNotificationProvider,
    });
    const loadButton = (await screen.findByLabelText("load")) as HTMLButtonElement;
    const hideInput = (await screen.findByTestId(testId)) as HTMLInputElement;
    const finish = holdLoadSessionArchive();
    await user.upload(hideInput, testFile());
    await vi.waitFor(() => expect(loadButton.disabled).toBeTruthy());
    // A recording started while loading
    act(() => setPanelState(SidePanelState.RECORDING));
    await finish();
    await waitForSessionUpdated(consoleDebugMock);
    // assert: still RECORDING, so Load stays disabled without the progress
    expect(loadButton.disabled).toBeTruthy();
    expect(within(loadButton).queryByRole("progressbar")).toBeNull();
  });

  // Test a file picker dialog...
  test("Upload files: success", async () => {
    const consoleDebugMock = vi.spyOn(console, "debug");
    const consoleInfoMock = vi.spyOn(console, "info");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    const files = [
      new File(['{"id": 123}'], "test0.har", { type: "application/json" }),
      new File(['{"id": 456}'], "test1.har", { type: "application/json" }),
      new File(['{"id": 789}'], "test2.json", { type: "application/json" }),
    ];

    // []
    // An empty selection does not change the input, so no change event fires.
    testSessions = [];
    await user.upload(hideInput, []);
    expect(hideInput.files).toHaveLength(0);

    // [test0.har]
    testSessions = testSessionSummaries.slice(0, 1);
    consoleDebugMock.mockClear();
    consoleInfoMock.mockClear();
    await user.upload(hideInput, files.slice(0, 1));
    await waitForSessionUpdated(consoleDebugMock);
    expect(hideInput.files).toHaveLength(0);
    expect(consoleInfoMock).toHaveBeenCalledWith(expect.stringMatching(/Loaded "test0.har"/));
    // Only the name and the size are logged, not the content
    expect(consoleDebugMock).toHaveBeenCalledWith('[1234]: Read "test0.har" (11 bytes)');
    const debugArgs = consoleDebugMock.mock.calls.flat();
    expect(debugArgs).not.toContain('{"id": 123}');
    expect(debugArgs).not.toContainEqual({ id: 123 });

    // [test0.har, test1.har, test2.json]
    // Files are processed concurrently, so the order of the logs is not fixed.
    testSessions = testSessionSummaries.slice(0, 3);
    consoleDebugMock.mockClear();
    consoleInfoMock.mockClear();
    await user.upload(hideInput, files);
    await waitForSessionUpdated(consoleDebugMock);
    expect(hideInput.files).toHaveLength(0);
    for (const name of ["test0.har", "test1.har", "test2.json"]) {
      expect(consoleInfoMock).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`Loaded "${name}"`)),
      );
    }
  });

  test("Upload files: failure", async () => {
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    // not_json.har
    // The text is passed to the service as it is, and the service reports that it is not JSON.
    const message = "Failed to parse HTTP archive";
    vi.mocked(loadSessionArchive).mockResolvedValueOnce(new Error(message));
    const notJsonFile = new File(["not_json"], "not_json.har", { type: "application/json" });
    await user.upload(hideInput, notJsonFile);
    await vi.waitFor(() =>
      expect(consoleErrorMock).toHaveBeenLastCalledWith(
        expect.stringMatching(/Failed to load "not_json.har":/),
        expect.objectContaining({ message }),
      ),
    );
    expect(loadSessionArchive).toHaveBeenLastCalledWith(1234, "not_json");
    await expectErrorNotification("Failed to load 1 file.", `not_json.har: ${message}`);

    // decode_error.har
    const decodeErrorFile = new File([new Uint8Array([0x80])], "decode_error.har", {
      type: "application/json",
    });
    await user.upload(hideInput, decodeErrorFile);
    await vi.waitFor(() =>
      expect(consoleErrorMock).toHaveBeenLastCalledWith(
        expect.stringMatching(/Failed to TextDecoder.decode:/),
        expect.any(TypeError),
      ),
    );
    // The new failure replaces the one shown
    await vi.waitFor(() =>
      expect(screen.getByRole("alertdialog").textContent).toContain("decode_error.har: "),
    );
    expect(screen.getByRole("alertdialog").textContent).not.toContain("not_json.har");
  });

  test("Upload files: failure: empty file", async () => {
    const consoleDebugMock = vi.spyOn(console, "debug");
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    await user.upload(hideInput, new File([], "empty.har", { type: "application/json" }));
    // The handler runs to the end instead of waiting for the empty file forever.
    await waitForSessionUpdated(consoleDebugMock);
    expect(consoleErrorMock).toHaveBeenCalledWith(
      expect.stringMatching(/Failed to read "empty.har":/),
      expect.objectContaining({ message: expect.stringMatching(/empty/) }),
    );
    await expectErrorNotification("Failed to load 1 file.", "empty.har: The file is empty");
  });

  test("Upload files: failure: empty file with a valid file", async () => {
    testSessions = testSessionSummaries.slice(0, 1);
    const consoleDebugMock = vi.spyOn(console, "debug");
    const consoleInfoMock = vi.spyOn(console, "info");
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    await user.upload(hideInput, [
      new File([], "empty.har", { type: "application/json" }),
      new File(['{"id": 123}'], "test0.har", { type: "application/json" }),
    ]);
    // The valid file is loaded and the sessions are updated.
    await waitForSessionUpdated(consoleDebugMock);
    expect(consoleInfoMock).toHaveBeenCalledWith(expect.stringMatching(/Loaded "test0.har"/));
    expect(consoleErrorMock).toHaveBeenCalledWith(
      expect.stringMatching(/Failed to read "empty.har":/),
      expect.objectContaining({ message: expect.stringMatching(/empty/) }),
    );
    await expectErrorNotification("Failed to load 1 file.", "empty.har: The file is empty");
  });

  test("Upload files: failure: FileReader error", async () => {
    // Fail the read without a real I/O error.
    const readSpy = vi
      .spyOn(FileReader.prototype, "readAsArrayBuffer")
      .mockImplementationOnce(function (this: FileReader) {
        this.dispatchEvent(new ProgressEvent("error"));
      });
    onTestFinished(() => readSpy.mockRestore());
    const consoleDebugMock = vi.spyOn(console, "debug");
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    await user.upload(
      hideInput,
      new File(['{"id": 123}'], "test0.har", { type: "application/json" }),
    );
    await waitForSessionUpdated(consoleDebugMock);
    expect(consoleErrorMock).toHaveBeenCalledWith(
      expect.stringMatching(/Failed to read "test0.har":/),
      expect.any(Error),
    );
    await expectErrorNotification("Failed to load 1 file.", "test0.har");
  });

  test("Upload files: failure: FileReader throws", async () => {
    const message = "TEST: readAsArrayBuffer threw";
    const readSpy = vi
      .spyOn(FileReader.prototype, "readAsArrayBuffer")
      .mockImplementationOnce(() => {
        throw new Error(message);
      });
    onTestFinished(() => readSpy.mockRestore());
    const consoleDebugMock = vi.spyOn(console, "debug");
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    await user.upload(hideInput, [
      new File(['{"id": 123}'], "test0.har", { type: "application/json" }),
      new File(['{"id": 456}'], "test1.har", { type: "application/json" }),
    ]);
    // The file is counted as failed and logged, and the other file is loaded.
    await waitForSessionUpdated(consoleDebugMock);
    expect(consoleErrorMock).toHaveBeenCalledWith(
      expect.stringMatching(/Failed to load "test0.har":/),
      expect.objectContaining({ message }),
    );
    const dialog = await expectErrorNotification("Failed to load 1 file.", `test0.har: ${message}`);
    expect(dialog.textContent).not.toContain("test1.har");
  });

  test("Upload files: failure: loadSessionArchive", async () => {
    const message = "TEST: loadSessionArchive failed";
    testIds = new Error(message);
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    await user.upload(hideInput, [
      new File(['{"id": 123}'], "test0.har", { type: "application/json" }),
    ]);
    await vi.waitFor(() =>
      expect(consoleErrorMock).toHaveBeenLastCalledWith(
        expect.stringMatching(/Failed to load "test0.har":/),
        expect.objectContaining({ message }),
      ),
    );
    await expectErrorNotification("Failed to load 1 file.", `test0.har: ${message}`);
  });

  test("Upload files: failure: loadSessionArchive throws", async () => {
    const message = "TEST: loadSessionArchive threw";
    vi.mocked(loadSessionArchive).mockImplementationOnce(async () => {
      throw new Error(message);
    });
    const consoleDebugMock = vi.spyOn(console, "debug");
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    await user.upload(hideInput, [
      new File(['{"id": 123}'], "test0.har", { type: "application/json" }),
    ]);
    // The exception is logged with the file name, and the handler runs to the end.
    await waitForSessionUpdated(consoleDebugMock);
    expect(consoleErrorMock).toHaveBeenCalledWith(
      expect.stringMatching(/Failed to load "test0.har":/),
      expect.objectContaining({ message }),
    );
    await expectErrorNotification("Failed to load 1 file.", `test0.har: ${message}`);
  });

  test("Upload files: failure: getSessionSummaries", async () => {
    const message = "TEST: getSessionSummaries failed";
    testSessions = new Error(message);
    const consoleInfoMock = vi.spyOn(console, "info");
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    const file = new File(['{"id": 123}'], "test0.har", { type: "application/json" });
    const changeEventCount = () =>
      consoleInfoMock.mock.calls.filter(([msg]) => /Capture a change event/.test(String(msg)))
        .length;

    await user.upload(hideInput, file);
    await vi.waitFor(() =>
      expect(consoleErrorMock).toHaveBeenLastCalledWith(
        expect.stringMatching(/Failed to getSessionSummaries:/),
        expect.objectContaining({ message }),
      ),
    );
    expect(changeEventCount()).toBe(1);
    await expectErrorNotification("Failed to update the list.", message);

    // The input is reset even though loading failed, so selecting the same file
    // again fires another change event.
    expect(hideInput.files).toHaveLength(0);
    consoleErrorMock.mockClear();
    await user.upload(hideInput, file);
    await vi.waitFor(() =>
      expect(consoleErrorMock).toHaveBeenLastCalledWith(
        expect.stringMatching(/Failed to getSessionSummaries:/),
        expect.objectContaining({ message }),
      ),
    );
    expect(changeEventCount()).toBe(2);
  });

  test("Upload files: failure: getSessionSummaries throws", async () => {
    const message = "TEST: getSessionSummaries threw";
    vi.mocked(getSessionSummaries).mockImplementationOnce(async () => {
      throw new Error(message);
    });
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    await user.upload(hideInput, [
      new File(['{"id": 123}'], "test0.har", { type: "application/json" }),
    ]);
    // The exception is logged instead of becoming an unhandled rejection.
    await vi.waitFor(() =>
      expect(consoleErrorMock).toHaveBeenLastCalledWith(
        expect.stringMatching(/Failed to getSessionSummaries:/),
        expect.objectContaining({ message }),
      ),
    );
    await expectErrorNotification("Failed to update the list.", message);
  });

  test("Upload files: failure: several files and getSessionSummaries", async () => {
    testSessions = new Error("TEST: getSessionSummaries failed");
    // The service fails on the text that is not JSON, as the real one does
    vi.mocked(loadSessionArchive).mockImplementation(async (_tabId, har) =>
      har === "not_json" ? new Error("Failed to parse HTTP archive") : testIds,
    );
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { hideInput } = await renderLoadButton(testId);

    await user.upload(hideInput, [
      new File([], "empty.har", { type: "application/json" }),
      new File(['{"id": 123}'], "test0.har", { type: "application/json" }),
      new File(["not_json"], "not_json.har", { type: "application/json" }),
    ]);
    await vi.waitFor(() =>
      expect(consoleErrorMock).toHaveBeenLastCalledWith(
        expect.stringMatching(/Failed to getSessionSummaries:/),
        expect.any(Error),
      ),
    );
    // The failures of the files are shown at once, and are not replaced by the failure to
    // update the list.
    const alert = await expectErrorNotification("Failed to load 2 files.");
    const items = within(alert).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "empty.har: The file is empty",
      "not_json.har: Failed to parse HTTP archive",
    ]);
    expect(alert.textContent).not.toContain("Failed to update the list.");
  });
});
