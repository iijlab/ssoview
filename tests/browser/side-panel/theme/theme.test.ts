/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// target
import { scrollbarSx, theme } from "@/side-panel/theme/theme.ts";
// test
import { describe, expect, test } from "vitest";

describe("theme", () => {
  test("Always dark", () => {
    expect(theme.palette.mode).toBe("dark");
  });

  test("Colors of the side panel", () => {
    // grey[700], grey[600] and lightGreen.A400
    expect(theme.palette.scrollbar).toEqual({ thumb: "#616161", thumbHover: "#757575" });
    expect(theme.palette.recording).toBe("#76ff03");
  });

  test("scrollbarSx takes the colors from the theme", () => {
    const sx = scrollbarSx(theme);
    expect(sx["&::-webkit-scrollbar-thumb"].backgroundColor).toBe("#616161");
    expect(sx["&::-webkit-scrollbar-thumb:hover"].backgroundColor).toBe("#757575");
  });
});
