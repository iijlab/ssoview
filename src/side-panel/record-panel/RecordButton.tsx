/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import React from "react";
import { Fab, type FabOwnProps } from "@mui/material";
import { Start } from "@mui/icons-material";
// side-panel
import { SidePanelState } from "@/side-panel/side-panel-state.ts";
import { useErrorNotification } from "@/side-panel/error/error-notification.ts";
import { catchError } from "@/side-panel/error/catch-error.ts";
// local
import { startMonitoring } from "@/common/rpc.ts";

interface RecordButtonProps extends FabOwnProps {
  tabId: number;
  panelState: SidePanelState;
  setPanelState: React.Dispatch<React.SetStateAction<SidePanelState>>;
  testId?: string;
}

const RecordButton = ({ tabId, panelState, setPanelState, testId, ...rest }: RecordButtonProps) => {
  const notifyError = useErrorNotification();
  const onClickRecord = async () => {
    console.info(`[${tabId}]: Click the Record button`);
    // Send message to service-worker
    const result = await catchError(() => startMonitoring(tabId));
    if (result instanceof Error) {
      console.error(`[${tabId}]: Failed to start monitoring:`, result);
      notifyError({ title: "Failed to start recording.", error: result });
      return;
    }
    // Managing state
    setPanelState(SidePanelState.RECORDING);
  };

  return (
    <Fab
      {...rest}
      variant="extended"
      size="medium"
      color="primary"
      id="record"
      name="record"
      onClick={onClickRecord}
      type="button"
      disabled={panelState !== SidePanelState.STOPPED}
      data-testid={testId}
    >
      <Start sx={{ mr: 1 }} />
      REC
    </Fab>
  );
};

export { RecordButton };
