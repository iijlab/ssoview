/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { type ReactNode, useCallback, useId, useState } from "react";
import { Alert, AlertTitle, Box, Modal } from "@mui/material";
// side-panel
import {
  type ErrorNotification,
  ErrorNotificationContext,
  errorMessage,
} from "@/side-panel/error-notification.ts";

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
 * The notification is modal: it covers the side panel until the user closes it with the close
 * button or the Escape key. A new failure replaces the one shown. It is placed under the tabs,
 * whose height is the toolbar height of the theme (the AppBar of SidePanel).
 */
const ErrorNotificationProvider = ({ children }: { children: ReactNode }) => {
  const titleId = useId();
  const bodyId = useId();
  const [notification, setNotification] = useState<ErrorNotification | null>(null);
  const notifyError = useCallback((n: ErrorNotification) => setNotification(n), []);
  const close = () => setNotification(null);

  return (
    <ErrorNotificationContext value={notifyError}>
      {children}
      <Modal
        open={notification !== null}
        onClose={(_event, reason) => {
          // Keep it open on a click outside, so that it is not closed before it is read
          if (reason === "backdropClick") {
            return;
          }
          close();
        }}
      >
        {/* The modal focuses this element when it opens, so it is the dialog */}
        <Box
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={bodyId}
          sx={{
            position: "absolute",
            top: 0,
            bottom: MARGIN,
            left: MARGIN,
            right: MARGIN,
            display: "flex",
            flexDirection: "column",
            outline: "none",
            // Let clicks around the notification reach the backdrop
            pointerEvents: "none",
          }}
        >
          {/* Same height as the tabs */}
          <Box sx={(theme) => ({ ...theme.mixins.toolbar, flexShrink: 0 })} />
          {notification !== null && (
            <Alert
              // The dialog is announced already. Do not nest another live region in it.
              role="none"
              severity="error"
              variant="filled"
              onClose={close}
              sx={{
                marginTop: GAP_UNDER_TABS,
                boxShadow: SHADOW,
                // Scroll a long notification instead of letting it run off the panel
                minHeight: 0,
                overflowY: "auto",
                pointerEvents: "auto",
              }}
            >
              <AlertTitle id={titleId}>{notification.title}</AlertTitle>
              <Box id={bodyId}>
                <ErrorNotificationBody notification={notification} />
              </Box>
            </Alert>
          )}
        </Box>
      </Modal>
    </ErrorNotificationContext>
  );
};

export { ErrorNotificationProvider };
