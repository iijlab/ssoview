/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { RemoveButton } from "@/side-panel/session-card/RemoveButton.tsx";

import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { useState } from "react";

import type { SessionSummary } from "@/common/models/session-summary.ts";
import { chrome } from "@/tests/browser/lib/chrome.ts";
import { testSessionSummaries } from "@/tests/browser/lib/test-session-summaries.ts";
import { expectErrorNotification } from "@/tests/browser/lib/expect-error-notification.ts";

import { ErrorNotificationProvider } from "@/side-panel/error/ErrorNotificationProvider.tsx";
import { deleteSession, getSessionSummaries } from "@/common/services/session-manager.ts";

vi.mock("@/common/services/session-manager.ts", () => ({
  deleteSession: vi.fn(async (): Promise<void | Error> => {
    return Promise.resolve(errDeleteSession);
  }),
  getSessionSummaries: vi.fn(async (): Promise<SessionSummary[] | Error> => {
    return Promise.resolve(testSessions);
  }),
}));

// @ts-expect-error "Ignore mismatches with mock types"
window.chrome = chrome;

let testSessions: SessionSummary[] | Error;
let errDeleteSession: undefined | Error;
// Called when the button updates the list
const setSessionSummariesSpy = vi.fn();

beforeEach(() => {
  errDeleteSession = undefined;
});

const TestRemoveButton = ({
  disabled,
  id,
  testId,
}: {
  disabled: boolean;
  id: string;
  testId?: string;
}) => {
  const tabId: number = 1234;
  // const testId = "remove-button";
  const [_sessionSummaries, setSessionSummaries] = useState<SessionSummary[]>([]);
  return (
    <RemoveButton
      tabId={tabId}
      sx={{ paddingTop: 0, paddingBottom: 0, marginLeft: 0 }}
      size="medium"
      disabled={disabled}
      id={id}
      setSessionSummaries={(sessions) => {
        setSessionSummariesSpy(sessions);
        setSessionSummaries(sessions);
      }}
      testId={testId}
    />
  );
};

const renderRemoveButton = async ({
  disabled,
  id,
  sessions,
}: {
  disabled: boolean;
  id: string;
  sessions?: SessionSummary[] | Error;
}) => {
  const testId = "remove-button";
  testSessions = sessions ? sessions : testSessionSummaries.slice(0, 1);
  render(<TestRemoveButton disabled={disabled} id={id} testId={testId} />, {
    wrapper: ErrorNotificationProvider,
  });
  // screen.debug();
  return {
    removeButton: (await screen.findByTestId(testId)) as HTMLButtonElement,
  };
};

describe("RemoveButton", () => {
  test("Render: disabled=false", async () => {
    const { removeButton } = await renderRemoveButton({
      disabled: false,
      id: "5678",
    });
    // assert
    expect(removeButton.name).toBe("remove");
    expect(removeButton.disabled).toBeFalsy();
  });

  test("Render: disabled=true", async () => {
    const { removeButton } = await renderRemoveButton({
      disabled: true,
      id: "9012",
    });
    // assert
    expect(removeButton.name).toBe("remove");
    expect(removeButton.disabled).toBeTruthy();
  });

  test("Click: OK", async () => {
    const consoleInfoMock = vi.spyOn(console, "info");
    const user = userEvent.setup();
    const { removeButton } = await renderRemoveButton({
      disabled: false,
      id: "3456",
    });
    // assert
    await user.click(removeButton);
    expect(consoleInfoMock).toHaveBeenLastCalledWith(
      expect.stringContaining("Remove session:"),
      expect.any(String),
    );
  });

  test("Click: failure: deleteSession", async () => {
    errDeleteSession = new Error("TEST: deleteSession failed");
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { removeButton } = await renderRemoveButton({ disabled: false, id: "1357" });
    // assert
    await user.click(removeButton);
    expect(consoleErrorMock).toHaveBeenLastCalledWith(
      expect.stringContaining("Failed to remove session:"),
      expect.objectContaining(errDeleteSession),
    );
    await expectErrorNotification("Failed to remove.", "TEST: deleteSession failed");
  });

  test("Click: Error", async () => {
    const consoleErrorMock = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const { removeButton } = await renderRemoveButton({
      disabled: false,
      id: "7890",
      sessions: new Error(),
    });
    // assert
    await user.click(removeButton);
    expect(consoleErrorMock).toHaveBeenLastCalledWith(
      expect.stringContaining("Failed to getSessionSummaries:"),
      expect.any(Error),
    );
    await expectErrorNotification("Failed to update the list.");
  });

  test("Click: failure: deleteSession throws", async () => {
    setSessionSummariesSpy.mockClear();
    vi.mocked(deleteSession).mockRejectedValueOnce(new Error("TEST: deleteSession threw"));
    const user = userEvent.setup();
    const { removeButton } = await renderRemoveButton({ disabled: false, id: "2468" });
    await user.click(removeButton);
    // assert
    await expectErrorNotification("Failed to remove.", "TEST: deleteSession threw");
    expect(setSessionSummariesSpy).not.toHaveBeenCalled();
  });

  test("Click: failure: getSessionSummaries throws", async () => {
    setSessionSummariesSpy.mockClear();
    vi.mocked(getSessionSummaries).mockRejectedValueOnce(
      new Error("TEST: getSessionSummaries threw"),
    );
    const user = userEvent.setup();
    const { removeButton } = await renderRemoveButton({ disabled: false, id: "3579" });
    await user.click(removeButton);
    // assert
    await expectErrorNotification("Failed to update the list.", "TEST: getSessionSummaries threw");
    expect(setSessionSummariesSpy).not.toHaveBeenCalled();
  });
});
