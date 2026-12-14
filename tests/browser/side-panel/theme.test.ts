/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// target
import { theme } from "@/side-panel/theme.ts";
// test
import { describe, expect, test } from "vitest";

describe("theme", () => {
  test("Always dark", () => {
    expect(theme.palette.mode).toBe("dark");
  });
});
