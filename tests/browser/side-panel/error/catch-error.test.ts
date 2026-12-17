/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { catchError } from "@/side-panel/error/catch-error.ts";

import { describe, expect, test } from "vitest";

describe("catchError", () => {
  test("returns the value that the call returns", async () => {
    expect(await catchError(async () => 1234)).toBe(1234);
    expect(await catchError(async () => undefined)).toBeUndefined();
  });

  test("returns the Error that the call returns", async () => {
    const err = new Error("returned");
    expect(await catchError(async () => err)).toBe(err);
  });

  test("returns a thrown Error", async () => {
    const err = new Error("thrown");
    expect(
      await catchError(async () => {
        throw err;
      }),
    ).toBe(err);
  });

  test("returns an Error thrown before the call returns a promise", async () => {
    const err = new Error("thrown at once");
    expect(
      await catchError(() => {
        throw err;
      }),
    ).toBe(err);
  });

  test("returns a thrown value that is not an Error as the cause of an Error", async () => {
    const value = { message: "not an Error" };
    const result = await catchError(async () => {
      throw value;
    });
    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Unexpected error");
    expect((result as Error).cause).toBe(value);
  });
});
