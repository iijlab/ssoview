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

  test("Render: a little bolder text than the body, except the message", () => {
    render(<ErrorPage msg={msg} testId={testId} />);
    expect(getComputedStyle(screen.getByText("Please reopen the side panel.")).fontWeight).toBe(
      "500",
    );
    expect(getComputedStyle(screen.getByText("Error:")).fontWeight).toBe("500");
    // The heading stays bold, and the message keeps the normal weight
    expect(getComputedStyle(screen.getByRole("heading")).fontWeight).toBe("700");
    expect(getComputedStyle(screen.getByTestId(testId)).fontWeight).toBe("400");
  });

  test("Render: only the message in a monospace font", () => {
    render(<ErrorPage msg={msg} testId={testId} />);
    expect(getComputedStyle(screen.getByText("Error:")).fontFamily).toMatch(/^Roboto,/);
    expect(getComputedStyle(screen.getByTestId(testId)).fontFamily).toBe("monospace");
  });

  test("Render: wrap a long message at the width of the page", () => {
    const longMsg = `Failed to get active tabId: Error: ${"x".repeat(200)} ${"y ".repeat(200)}`;
    render(
      <div style={{ width: "320px" }}>
        <ErrorPage msg={longMsg} testId={testId} />
      </div>,
    );
    const errorMsg = screen.getByTestId(testId);
    // Wrapped, instead of scrolling sideways
    expect(errorMsg.scrollWidth).toBeLessThanOrEqual(errorMsg.clientWidth);
    expect(errorMsg.getBoundingClientRect().right).toBeLessThanOrEqual(320);
  });

  test("Render: keep the line breaks of the message", () => {
    render(<ErrorPage msg={"line 1\nline 2"} testId={testId} />);
    expect(screen.getByTestId(testId).innerText).toBe("line 1\nline 2");
  });
});
