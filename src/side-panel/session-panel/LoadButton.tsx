/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import React, { useEffect, useRef } from "react";
import { Box, CircularProgress, Fab, type FabOwnProps } from "@mui/material";
import { FileUpload } from "@mui/icons-material";
// side-panel
import { SidePanelState } from "@/side-panel/config.ts";
import {
  type ErrorNotificationItem,
  useErrorNotification,
} from "@/side-panel/error-notification.ts";
// local
import { loadSessionArchive } from "@/common/services/session-archiver.ts";
import type { SessionSummary } from "@/common/models/session-summary.ts";
import { getSessionSummaries } from "@/common/services/session-manager.ts";

const HideInput = ({
  ref,
  tabId,
  setPanelState,
  setSessionSummaries,
  testId,
}: {
  ref: React.RefObject<HTMLInputElement | null>;
  tabId: number;
  setPanelState: React.Dispatch<React.SetStateAction<SidePanelState>>;
  setSessionSummaries: React.Dispatch<React.SetStateAction<SessionSummary[]>>;
  testId?: string;
}) => {
  const notifyError = useErrorNotification();
  // Loads the files, shows their failures, and updates the list.
  const loadFiles = async (files: File[]) => {
    // Each file resolves to its failure, or to undefined when it was loaded.
    const results = await Promise.allSettled(
      files.map(async (file): Promise<ErrorNotificationItem | undefined> => {
        // Read errors are logged here and resolved as Error values, like the services do.
        const har = await new Promise<string | Error>((resolve) => {
          // Create FileReader
          const reader = new FileReader();
          // Set EventHandler
          reader.addEventListener("load", () => {
            // Settle the promise for an empty file too, or the handler never finishes.
            if (!(reader.result instanceof ArrayBuffer) || reader.result.byteLength === 0) {
              const err = new Error(
                reader.result instanceof ArrayBuffer
                  ? "The file is empty"
                  : "The file was not read as an ArrayBuffer",
              );
              console.error(`[${tabId}]: Failed to read "${file.name}":`, err);
              resolve(err);
              return;
            }
            const utf8decoder = new TextDecoder("utf-8", { fatal: true }); // default "utf-8" or "utf8"
            try {
              const har = utf8decoder.decode(new Uint8Array(reader.result));
              // Log the size, not the content, which can be large.
              // The service parses the text and checks that it is a HAR.
              console.debug(`[${tabId}]: Read "${file.name}" (${reader.result.byteLength} bytes)`);
              resolve(har);
            } catch (err) {
              if (err instanceof TypeError) {
                console.error(`[${tabId}]: Failed to TextDecoder.decode:`, err);
              } else {
                console.error(`[${tabId}]: Failed to read "${file.name}":`, err);
              }
              resolve(err instanceof Error ? err : new Error(String(err)));
            }
          });
          reader.addEventListener("error", () => {
            // The event only says that the read failed. reader.error holds the cause.
            const err = reader.error ?? new Error("Failed to read the file");
            console.error(`[${tabId}]: Failed to read "${file.name}":`, err);
            resolve(err);
          });
          // Read a file
          reader.readAsArrayBuffer(file);
        });
        if (har instanceof Error) {
          // Already logged above
          return { name: file.name, error: har };
        }
        // The services return errors as values, but log an unexpected exception too
        // instead of letting Promise.allSettled swallow it.
        try {
          const ids = await loadSessionArchive(tabId, har);
          if (ids instanceof Error) {
            console.error(`[${tabId}]: Failed to loadSessionArchive:`, ids);
            return { name: file.name, error: ids };
          }
        } catch (err) {
          console.error(`[${tabId}]: Failed to load "${file.name}":`, err);
          return { name: file.name, error: err };
        }
        console.info(`[${tabId}]: Loaded "${file.name}"`);
        return undefined;
      }),
    );
    const failures = results.flatMap((r, i): ErrorNotificationItem[] => {
      if (r.status === "fulfilled") {
        return r.value !== undefined ? [r.value] : [];
      }
      // The function above handles its errors, but do not lose a file if it throws anyway
      const name = files[i]?.name ?? "";
      console.error(`[${tabId}]: Failed to load "${name}":`, r.reason);
      return [{ name, error: r.reason }];
    });
    // Show the failures of all the files at once. A failure to update the list after them is
    // only logged, so that it does not replace them.
    if (failures.length > 0) {
      notifyError({
        title: `Failed to load ${failures.length} ${failures.length === 1 ? "file" : "files"}.`,
        items: failures,
      });
    }

    // React does not await this handler, so an exception here would be an unhandled rejection.
    let sessions: Awaited<ReturnType<typeof getSessionSummaries>>;
    try {
      sessions = await getSessionSummaries(tabId);
    } catch (err) {
      console.error(`[${tabId}]: Failed to getSessionSummaries:`, err);
      if (failures.length === 0) {
        notifyError({ title: "Failed to update the list.", error: err });
      }
      return;
    }
    if (sessions instanceof Error) {
      console.error(`[${tabId}]: Failed to getSessionSummaries:`, sessions);
      if (failures.length === 0) {
        notifyError({ title: "Failed to update the list.", error: sessions });
      }
      return;
    }
    setSessionSummaries(sessions);
    console.debug(`[${tabId}]: Session updated:`, { sessionSummaries: sessions });
  };

  const onChangeInput = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    console.info(`[${tabId}]: Capture a change event by selecting files`);

    const fileList = ev.target.files;
    if (fileList === null) {
      console.error(`[${tabId}]: fileList is null`);
      return;
    }

    // Copy the files, then reset the input before loading. Otherwise selecting the same file
    // again does not fire onChange, including after a failed load.
    const files = Array.from(fileList);
    ev.target.value = "";

    // Disable Load and REC until the list is updated, so that the same files are not loaded
    // twice. Set it after the files are selected, not when the picker opens: a canceled picker
    // may not fire the cancel event, and the panel would stay in LOADING.
    // Enter it only from STOPPED: REC can be clicked before Load, and the recording can start
    // while the picker is open. Then keep RECORDING.
    setPanelState((state) => (state === SidePanelState.STOPPED ? SidePanelState.LOADING : state));
    try {
      await loadFiles(files);
    } finally {
      // Do not overwrite a state set while loading either (e.g. RECORDING, if the recording
      // started after the files were selected).
      setPanelState((state) => (state === SidePanelState.LOADING ? SidePanelState.STOPPED : state));
    }
  };

  // React calls onCancel only for <dialog>, not for <input>, so listen to the event directly.
  // Replace this with onCancel when React supports it for <input>.
  useEffect(() => {
    const input = ref.current;
    if (input === null) {
      return;
    }
    const onCancel = () => {
      console.info(`[${tabId}]: Cancel the file selection`);
    };
    input.addEventListener("cancel", onCancel);
    return () => input.removeEventListener("cancel", onCancel);
  }, [ref, tabId]);

  return (
    <input
      ref={ref}
      type="file"
      id="loadFile"
      onChange={onChangeInput}
      accept="application/json, .har, .json"
      multiple
      style={{ display: "none" }}
      data-testid={testId}
    />
  );
};

interface LoadButtonProps extends FabOwnProps {
  tabId: number;
  panelState: SidePanelState;
  setPanelState: React.Dispatch<React.SetStateAction<SidePanelState>>;
  setSessionSummaries: React.Dispatch<React.SetStateAction<SessionSummary[]>>;
  testId?: string;
}

const LoadButton = ({
  tabId,
  panelState,
  setPanelState,
  setSessionSummaries,
  testId,
  ...rest
}: LoadButtonProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const loading = panelState === SidePanelState.LOADING;
  const onClickLoad = async () => {
    console.info(`[${tabId}]: Click the Load button`);
    inputRef.current?.click(); // Send click event to <input> tag
  };

  return (
    <Box
      sx={{
        textAlign: "center",
        width: "100%",
      }}
    >
      <Fab
        {...rest}
        variant="extended"
        size="medium"
        color="primary"
        id="load"
        name="load"
        onClick={onClickLoad}
        type="button"
        disabled={panelState !== SidePanelState.STOPPED}
        aria-label="load"
        aria-busy={loading}
      >
        {loading ? (
          // Same size as the icon
          <CircularProgress size={24} color="inherit" sx={{ mr: 1 }} />
        ) : (
          <FileUpload sx={{ mr: 1 }} />
        )}
        Load
      </Fab>
      <HideInput
        ref={inputRef}
        tabId={tabId}
        setPanelState={setPanelState}
        setSessionSummaries={setSessionSummaries}
        testId={testId}
      />
    </Box>
  );
};

export { LoadButton };
