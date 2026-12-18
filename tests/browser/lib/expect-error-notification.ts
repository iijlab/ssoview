/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { expect } from "vitest";
import { screen } from "@testing-library/react";

/** Waits for the error notification, and checks that it shows the title and the messages. */
export async function expectErrorNotification(title: string, ...messages: string[]) {
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain(title);
  for (const message of messages) {
    expect(dialog.textContent).toContain(message);
  }
  return dialog;
}
