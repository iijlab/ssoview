/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// The start and stop requests, the side panel closing, and onDetach each read the tracing state
// and then change it over several awaits. Running them one at a time keeps one from acting on a
// state that another is about to change.
//
// A task must not run another task through this function and wait for it, or it waits for itself.

let lastTask: Promise<unknown> = Promise.resolve();

export function runTracingControl<T>(task: () => Promise<T>): Promise<T> {
  const result = lastTask.then(task);
  lastTask = result.catch(() => {});
  return result;
}
