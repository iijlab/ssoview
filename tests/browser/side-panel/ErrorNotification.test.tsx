/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { ErrorNotificationProvider } from "@/side-panel/ErrorNotification.tsx";

import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";

import {
  type ErrorNotification,
  type NotifyError,
  useErrorNotification,
} from "@/side-panel/error-notification.ts";

// Gives the test the notifyError function of the provider
const Probe = ({ onNotify }: { onNotify: (notify: NotifyError) => void }) => {
  onNotify(useErrorNotification());
  return null;
};

const renderProvider = () => {
  let notify: NotifyError = () => {};
  const onClickBelow = vi.fn();
  render(
    <ErrorNotificationProvider>
      <Probe onNotify={(n) => (notify = n)} />
      <button type="button" onClick={onClickBelow}>
        BELOW
      </button>
    </ErrorNotificationProvider>,
  );
  return {
    notifyError: (n: ErrorNotification) => notify(n),
    onClickBelow,
  };
};

describe("ErrorNotification", () => {
  test("Nothing is shown at first", async () => {
    renderProvider();
    // assert
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("button", { name: "BELOW" })).toBeTruthy();
  });

  test("Show the title and the message of the error", async () => {
    const { notifyError } = renderProvider();
    notifyError({ title: "Failed to start recording.", error: new Error("TEST: quota exceeded") });
    // assert
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Failed to start recording.");
    expect(dialog.textContent).toContain("TEST: quota exceeded");
  });

  test("Show only the title when there is no message", async () => {
    const { notifyError } = renderProvider();
    notifyError({ title: "Failed to save.", error: new Error() });
    // assert
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toBe("Failed to save.");
  });

  test("Show a value that is not an Error as a string", async () => {
    const { notifyError } = renderProvider();
    notifyError({ title: "Failed to save.", error: "TEST: not an Error" });
    // assert
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("TEST: not an Error");
  });

  test("Show the messages of the causes", async () => {
    const { notifyError } = renderProvider();
    const reason = new Error("TEST: another debugger is attached");
    notifyError({
      title: "Failed to start recording.",
      error: new Error("TEST: attach failed", { cause: new Error("", { cause: reason }) }),
    });
    // assert
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("TEST: attach failed: TEST: another debugger is attached");
  });

  test("Stop following the causes at a cycle", async () => {
    const { notifyError } = renderProvider();
    const error = new Error("TEST: cycle");
    error.cause = error;
    notifyError({ title: "Failed to save.", error });
    // assert
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toBe("Failed to save.TEST: cycle");
  });

  test("Show the causes of the failed items", async () => {
    const { notifyError } = renderProvider();
    notifyError({
      title: "Failed to load 1 file.",
      items: [{ name: "a.har", error: new Error("TEST: load failed", { cause: "TEST: reason" }) }],
    });
    // assert
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("listitem").textContent).toBe(
      "a.har: TEST: load failed: TEST: reason",
    );
  });

  test("It is a modal dialog named by the title, and it takes the focus", async () => {
    const { notifyError } = renderProvider();
    notifyError({ title: "Failed to remove.", error: new Error("TEST: removed already") });
    // assert
    const dialog = await screen.findByRole("alertdialog", {
      name: "Failed to remove.",
      description: "TEST: removed already",
    });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    // No live region is nested in the dialog
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBeTruthy());
  });

  test("List the failed items", async () => {
    const { notifyError } = renderProvider();
    notifyError({
      title: "Failed to load 2 files.",
      items: [
        { name: "empty.har", error: new Error("The file is empty") },
        { name: "broken.json", error: new SyntaxError("TEST: not JSON") },
      ],
    });
    // assert
    const dialog = await screen.findByRole("alertdialog");
    const items = within(dialog).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "empty.har: The file is empty",
      "broken.json: TEST: not JSON",
    ]);
  });

  test("A new failure replaces the one shown", async () => {
    const { notifyError } = renderProvider();
    notifyError({ title: "TEST: first", error: new Error("first") });
    await screen.findByText("TEST: first");
    notifyError({ title: "TEST: second", error: new Error("second") });
    // assert
    await screen.findByText("TEST: second");
    expect(screen.queryByText("TEST: first")).toBeNull();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
  });

  test("Close with the close button", async () => {
    const user = userEvent.setup();
    const { notifyError } = renderProvider();
    notifyError({ title: "TEST: close", error: new Error("close") });
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    // assert
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  test("Close with the Escape key", async () => {
    const user = userEvent.setup();
    const { notifyError } = renderProvider();
    notifyError({ title: "TEST: escape", error: new Error("escape") });
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    // assert
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  test("Keep it open on a click outside, and block the elements below", async () => {
    const user = userEvent.setup();
    const { notifyError, onClickBelow } = renderProvider();
    notifyError({ title: "TEST: modal", error: new Error("modal") });
    await screen.findByRole("alertdialog");
    // The modal hides the elements below from the accessibility tree
    expect(screen.queryByRole("button", { name: "BELOW" })).toBeNull();
    // The backdrop covers the button: a click at the button hits the backdrop
    const below = screen.getByText("BELOW");
    const rect = below.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    expect(hit).not.toBeNull();
    expect(below.contains(hit)).toBeFalsy();
    await user.click(hit!);
    // assert
    expect(onClickBelow).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog");
    // The modal takes the focus back, so the Escape key still works
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBeTruthy());
    await user.keyboard("{Escape}");
    // After closing, the button can be clicked again
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "BELOW" }));
    expect(onClickBelow).toHaveBeenCalledOnce();
  });
});
