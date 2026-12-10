/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { expect, it, vi } from "vitest";
import { runTracingControl } from "./tracing-control-serializer.ts";

it("runs each task after the previous one has finished", async () => {
  const steps: string[] = [];
  let finishFirst!: () => void;
  const first = runTracingControl(async () => {
    steps.push("first started");
    await new Promise<void>((resolve) => (finishFirst = resolve));
    steps.push("first finished");
    return 1;
  });
  const second = runTracingControl(async () => {
    steps.push("second started");
    return 2;
  });

  await vi.waitFor(() => expect(steps).toEqual(["first started"]), { interval: 1 });
  finishFirst();

  expect(await Promise.all([first, second])).toEqual([1, 2]);
  expect(steps).toEqual(["first started", "first finished", "second started"]);
});

it("runs the next task after a task has rejected", async () => {
  const failure = new Error("failed");
  const first = runTracingControl(async () => {
    throw failure;
  });
  const second = runTracingControl(async () => "ran");

  await expect(first).rejects.toBe(failure);
  expect(await second).toBe("ran");
});
