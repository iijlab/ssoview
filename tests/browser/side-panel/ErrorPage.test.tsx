/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// target
import { ErrorPage } from "@/side-panel/ErrorPage.tsx";
// test
import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";

describe("ErrorPage", () => {
  const testId = "error-page";
  const msg = "This is the test error message";

  test("Render: ErrorPage", () => {
    render(<ErrorPage msg={msg} testId={testId} />);
    // screen.debug();
    const errorMsg = screen.getByTestId(testId) as HTMLPreElement;
    expect(errorMsg.innerText).toBe(msg);
  });

  test("Render: in the dark theme of the side panel", () => {
    render(<ErrorPage msg={msg} testId={testId} />);
    // error.main of the dark theme, red[500]
    expect(getComputedStyle(screen.getByRole("heading")).color).toBe("rgb(244, 67, 54)");
    // background.default of the dark theme, set by CssBaseline
    expect(getComputedStyle(document.body).backgroundColor).toBe("rgb(18, 18, 18)");
    // CssBaseline removes the margin of the body, so the page keeps its own
    expect(screen.getByText("Error:").getBoundingClientRect().left).toBe(8);
  });
});
