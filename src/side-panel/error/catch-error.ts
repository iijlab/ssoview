/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

/**
 * Calls a service that returns an Error on failure, and returns a thrown exception as an Error
 * too, so that the caller handles both in one place.
 *
 * Wrap the calls of such services with it. Surround the Chrome APIs that throw on failure (such
 * as chrome.downloads.download) with try/catch instead.
 */
const catchError = async <T>(call: () => Promise<T | Error>): Promise<T | Error> => {
  try {
    return await call();
  } catch (err) {
    // Keep a thrown value that is not an Error as the cause, and let errorMessage show it
    return err instanceof Error ? err : new Error("Unexpected error", { cause: err });
  }
};

export { catchError };
