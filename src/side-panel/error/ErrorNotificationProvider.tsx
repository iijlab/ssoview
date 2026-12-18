/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { Alert, AlertTitle, Box, Dialog } from "@mui/material";
// side-panel
import {
  type ErrorNotification,
  ErrorNotificationContext,
} from "@/side-panel/error/error-notification.ts";
import { errorMessage } from "@/side-panel/error/error-message.ts";

// Layout of the notification. Adjust these after checking it in the side panel.
const MARGIN = "16px";
const GAP_UNDER_TABS = "8px";
const SHADOW = 12;

const ErrorNotificationBody = ({ notification }: { notification: ErrorNotification }) => {
  const { items, error } = notification;
  if (items !== undefined && items.length > 0) {
    return (
      <Box component="ul" sx={{ margin: 0, paddingLeft: 2, overflowWrap: "anywhere" }}>
        {items.map((item, i) => {
          const message = errorMessage(item.error);
          return (
            <li key={i}>
              <Box component="span" sx={{ fontWeight: "bold" }}>
                {item.name}
              </Box>
              {message !== undefined && `: ${message}`}
            </li>
          );
        })}
      </Box>
    );
  }
  const message = errorMessage(error);
  if (message === undefined) {
    return null;
  }
  return <Box sx={{ overflowWrap: "anywhere" }}>{message}</Box>;
};

/**
 * Shows the failures passed to notifyError (see useErrorNotification).
 *
 * The notification is an alert dialog: it covers the side panel until the user closes it with the
 * close button or the Escape key, and the close button takes the focus. A new failure replaces the
 * one shown. It is placed under the tabs, whose height is the toolbar height of the theme (the
 * AppBar of SidePanel).
 */
const ErrorNotificationProvider = ({ children }: { children: ReactNode }) => {
  const titleId = useId();
  const bodyId = useId();
  // The notification shown. It is kept while the dialog fades out, so that the content and the
  // focus on its close button stay until the end.
  const [notification, setNotification] = useState<ErrorNotification | null>(null);
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  // The element that had the focus before the notification opened, to give the focus back to
  const focusToRestore = useRef<HTMLElement | null>(null);
  const notifyError = useCallback((n: ErrorNotification) => {
    // Keep the first one when a new failure replaces the one shown, or when it opens again while
    // fading out
    if (focusToRestore.current === null && document.activeElement instanceof HTMLElement) {
      focusToRestore.current = document.activeElement;
    }
    setNotification(n);
    setOpen(true);
  }, []);
  const close = () => setOpen(false);
  // The modal hides the rest of the page with aria-hidden until it has faded out. Give the focus
  // back after that, not when it starts to close, or the focus would be inside aria-hidden.
  const onExited = () => {
    const target = focusToRestore.current;
    focusToRestore.current = null;
    const active = document.activeElement;
    // Do not take the focus back if the user has moved it while fading out
    const focusInDialog =
      active === null || active === document.body || dialogRef.current?.contains(active) === true;
    if (focusInDialog && target !== null && target !== document.body && target.isConnected) {
      target.focus();
    }
    setNotification(null);
  };

  return (
    <ErrorNotificationContext value={notifyError}>
      {children}
      <Dialog
        ref={dialogRef}
        open={open}
        onClose={(_event, reason) => {
          // Keep it open on a click outside, so that it is not closed before it is read
          if (reason === "backdropClick") {
            return;
          }
          close();
        }}
        disableRestoreFocus
        role="alertdialog"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        slotProps={{
          // Called after the modal has removed aria-hidden from the rest of the page
          transition: { onExited },
          container: {
            sx: (theme) => ({
              boxSizing: "border-box",
              flexDirection: "column",
              justifyContent: "flex-start",
              alignItems: "stretch",
              padding: `0 ${MARGIN} ${MARGIN}`,
              // Same height as the tabs
              "&::before": { content: '""', flexShrink: 0, ...theme.mixins.toolbar },
            }),
          },
          // The paper only holds the Alert, which gives the look of the notification
          paper: {
            sx: {
              margin: `${GAP_UNDER_TABS} 0 0`,
              maxWidth: "none",
              maxHeight: "none",
              minHeight: 0,
              overflow: "visible",
              background: "none",
              boxShadow: "none",
            },
          },
        }}
      >
        {notification !== null && (
          <Alert
            // The dialog is announced already. Do not nest another live region in it.
            role="none"
            severity="error"
            variant="filled"
            onClose={close}
            // The dialog interrupts the user, so the close button takes the focus
            slotProps={{ closeButton: { autoFocus: true } }}
            sx={{
              boxShadow: SHADOW,
              // Let it shrink to the panel, so that the message part of the Alert scrolls a long
              // notification instead of letting it run off the panel
              minHeight: 0,
            }}
          >
            <AlertTitle id={titleId}>{notification.title}</AlertTitle>
            <Box id={bodyId}>
              <ErrorNotificationBody notification={notification} />
            </Box>
          </Alert>
        )}
      </Dialog>
    </ErrorNotificationContext>
  );
};

export { ErrorNotificationProvider };
