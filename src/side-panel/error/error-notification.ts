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

export { ErrorNotificationContext, useErrorNotification };
export type { ErrorNotification, ErrorNotificationItem, NotifyError };
