/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { createContext, useContext } from "react";

/** A failure of one item, such as one of the files selected for loading. */
interface ErrorNotificationItem {
  name: string;
  error: unknown;
}

/** A failure to show to the user. */
interface ErrorNotification {
  /** A fixed sentence that says which operation failed */
  title: string;
  /** The cause, shown by its message. Not shown when items is not empty. */
  error?: unknown;
  /** The causes, when several items failed. Shown in place of error when not empty. */
  items?: ErrorNotificationItem[];
}

type NotifyError = (notification: ErrorNotification) => void;

// Without a provider, do nothing, so that a component can be rendered alone (e.g. in tests).
const ErrorNotificationContext = createContext<NotifyError>(() => {});

/**
 * Returns a function that shows a failure to the user.
 * How it is shown is up to ErrorNotificationProvider.
 */
const useErrorNotification = (): NotifyError => useContext(ErrorNotificationContext);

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

export { ErrorNotificationContext, errorMessage, useErrorNotification };
export type { ErrorNotification, ErrorNotificationItem, NotifyError };
