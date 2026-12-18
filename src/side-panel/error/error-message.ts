/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// Tested through the messages shown by the notification and the error page:
// tests/browser/side-panel/error/ErrorNotificationProvider.test.tsx and
// tests/browser/side-panel/load-side-panel-page.test.tsx

// The message of an error, or of a value thrown or given in its place
const messageOf = (value: unknown): string | undefined => {
  if (typeof value === "object" || typeof value === "function") {
    // An Error, or another object shown by its message instead of "[object Object]". Only a
    // string message is shown.
    const message = (value as { message?: unknown } | null)?.message;
    return typeof message === "string" ? message : undefined;
  }
  return String(value);
};

// The number of causes to follow at most
const MAX_CAUSES = 5;

/**
 * Returns the message to show for an error, or undefined if there is none.
 *
 * The messages of the causes are joined to it, because an error often wraps the actual reason
 * in its cause (e.g. "Failed to attach to debugger: Another debugger is already attached").
 *
 * A value that is not an Error is shown by the string message it has, if it is an object, or as a
 * string, if it is a primitive. Its cause is not followed.
 */
const errorMessage = (error: unknown): string | undefined => {
  const messages: string[] = [];
  // Stop at an error seen already, in case the causes make a cycle
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let i = 0; i <= MAX_CAUSES && current !== undefined && current !== null; i++) {
    if (seen.has(current)) {
      break;
    }
    seen.add(current);
    const message = messageOf(current);
    if (message) {
      messages.push(message);
    }
    current = current instanceof Error ? current.cause : undefined;
  }
  return messages.length > 0 ? messages.join(": ") : undefined;
};

export { errorMessage };
