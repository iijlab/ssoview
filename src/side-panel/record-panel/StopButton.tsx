/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import React from "react";
import { Fab, type FabOwnProps } from "@mui/material";
import { Stop } from "@mui/icons-material";
// side-panel
import { SidePanelState } from "@/side-panel/side-panel-state.ts";
import { useErrorNotification } from "@/side-panel/error/error-notification.ts";
import { catchError } from "@/side-panel/error/catch-error.ts";
// local
import type { SessionSummary } from "@/common/models/session-summary.ts";
import { stopMonitoring } from "@/common/rpc.ts";
import { getSessionSummaries } from "@/common/services/session-manager.ts";

interface StopButtonProps extends FabOwnProps {
  tabId: number;
  panelState: SidePanelState;
  setPanelState: React.Dispatch<React.SetStateAction<SidePanelState>>;
  setSessionSummaries: React.Dispatch<React.SetStateAction<SessionSummary[]>>;
  testId?: string;
}

const StopButton = ({
  tabId,
  panelState,
  setPanelState,
  setSessionSummaries,
  testId,
  ...rest
}: StopButtonProps) => {
  const notifyError = useErrorNotification();
  const onClickStop = async () => {
    console.info(`[${tabId}]: Click the Stop button`);
    // Send message to service-worker
    const result = await catchError(() => stopMonitoring(tabId));
    if (result instanceof Error) {
      console.error(`[${tabId}]: Failed to stop monitoring:`, result);
      notifyError({ title: "Failed to stop recording.", error: result });
      return;
    }
    // Managing state
    setPanelState(SidePanelState.STOPPED);
    // Update SessionCardList
    const sessions = await catchError(() => getSessionSummaries(tabId));
    if (sessions instanceof Error) {
      console.error(`[${tabId}]: Failed to getSessionSummaries:`, sessions);
      notifyError({ title: "Failed to update the list.", error: sessions });
      return;
    }
    console.debug(`[${tabId}]: Session updated:`, { sessionSummaries: sessions });
    setSessionSummaries(sessions);
  };

  return (
    <Fab
      {...rest}
      variant="extended"
      size="medium"
      color="primary"
      id="stop"
      name="stop"
      onClick={onClickStop}
      type="button"
      disabled={panelState !== SidePanelState.RECORDING}
      data-testid={testId}
    >
      <Stop sx={{ mr: 1 }} />
      STOP
    </Fab>
  );
};

export { StopButton };
