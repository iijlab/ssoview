/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import React from "react";
import { IconButton, type IconButtonOwnProps, Tooltip } from "@mui/material";
import { FileDownload } from "@mui/icons-material";
// side-panel
import { useErrorNotification } from "@/side-panel/error-notification.ts";
// local
import { dumpSessionArchive } from "@/common/services/session-archiver.ts";

interface SaveButtonProps extends IconButtonOwnProps {
  tabId: number;
  id: string;
  testId?: string;
}

const SaveButton = ({ tabId, id, testId, ...rest }: SaveButtonProps) => {
  const notifyError = useErrorNotification();
  const onClickSave = async (ev: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    // Stop propagating click events to SessionCard
    ev.stopPropagation();
    console.info(`[${tabId}]: Click the Save button`);
    // Send message to service-worker
    const result = await dumpSessionArchive(tabId, id);
    if (result instanceof Error) {
      console.error(`[${tabId}]: Failed to dump session:`, result);
      notifyError({ title: "Failed to save.", error: result });
      return;
    }
    const downloadUrl = URL.createObjectURL(
      new Blob([result], {
        type: "application/har+json", // Set the extension to .har
      }),
    );
    console.debug(`[${tabId}]: Create download URL:`, downloadUrl);
    // React does not await this handler, so an exception here would be an unhandled rejection.
    try {
      await chrome.downloads.download({
        url: downloadUrl,
        filename: `${id}.json`,
        saveAs: true,
      });
    } catch (err) {
      console.error(`[${tabId}]: Failed to download:`, err);
      notifyError({ title: "Failed to save.", error: err });
    } finally {
      URL.revokeObjectURL(downloadUrl); // Releases an existing object URL
    }
  };

  return (
    <Tooltip title="SAVE">
      <span>
        <IconButton
          {...rest}
          color="primary"
          name="save"
          onClick={onClickSave}
          data-testid={testId}
        >
          <FileDownload />
        </IconButton>
      </span>
    </Tooltip>
  );
};

export { SaveButton };
