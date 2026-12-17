/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { Activity, type SyntheticEvent, useEffect, useRef, useState } from "react";
import { AppBar, Box, Tab, Tabs, Toolbar } from "@mui/material";
// side-panel
import { RecordPanel } from "@/side-panel/record-panel/RecordPanel.tsx";
import { SessionPanel } from "@/side-panel/session-panel/SessionPanel.tsx";
import { SidePanelState } from "@/side-panel/side-panel-state.ts";
import { ErrorNotificationProvider } from "@/side-panel/error/ErrorNotificationProvider.tsx";
import { SidePanelThemeProvider } from "@/side-panel/theme/SidePanelThemeProvider.tsx";
import { useErrorNotification } from "@/side-panel/error/error-notification.ts";
import { catchError } from "@/side-panel/error/catch-error.ts";
// local
import type { SessionSummary } from "@/common/models/session-summary.ts";
import {
  type CaptureTerminatedReason,
  subscribeCaptureTerminatedEvent,
  subscribeSessionUpdateEvent,
} from "@/common/pubsub.ts";
import { getSessionSummaries } from "@/common/services/session-manager.ts";

const a11yProps = (index: number) => {
  return {
    id: `simple-tab-${index}`,
    "aria-controls": `simple-tabpanel-${index}`,
  };
};

// The content of the side panel, inside the providers of SidePanel
const SidePanelContent = ({ tabId, testId }: { tabId: number; testId?: string }) => {
  const notifyError = useErrorNotification();
  const [panelState, setPanelState] = useState<SidePanelState>(SidePanelState.STOPPED);
  const [sessionSummaries, setSessionSummaries] = useState<SessionSummary[]>([]);

  // Subscribe here, outside <Activity>. A subscription cannot be removed, and the effects of the
  // components inside <Activity> run again each time their tab is shown again.
  // tabId does not change while the side panel is open, so the handlers keep using the first one.
  const subscribedRef = useRef(false);
  useEffect(() => {
    // Run once, also when <StrictMode> runs the effects twice
    if (subscribedRef.current) {
      return;
    }
    subscribedRef.current = true;

    // Update
    {
      const err = subscribeSessionUpdateEvent(
        async (subscribeTabId: number, sessionId: string): Promise<void> => {
          const result = await catchError(() => getSessionSummaries(subscribeTabId));
          if (result instanceof Error) {
            console.error(`[${subscribeTabId}]: Failed to getSessionSummaries:`, result);
            return;
          }
          console.debug(`[${subscribeTabId}]: Session updated:`, {
            sessionId,
            sessionSummaries: result,
          });
          setSessionSummaries(result);
        },
      );
      if (err instanceof Error) {
        // Go on, so that the sessions already stored are still shown
        console.error(`[${tabId}]: subscribeSessionUpdateEvent failed:`, err);
      }
    }
    // Terminate
    {
      const err = subscribeCaptureTerminatedEvent(
        async (subscribeTabId: number, reason: CaptureTerminatedReason): Promise<void> => {
          console.info(`[${tabId}]: CaptureTerminatedEvent occurred:`, reason);
          // The recording of another tab ended. This panel's state is not about it.
          if (tabId !== subscribeTabId) {
            console.warn(`[${tabId}]: tabId mismatched: subscribeTabId = ${subscribeTabId}`);
            return;
          }
          // Stop only a recording. Do not overwrite another state (e.g. LOADING).
          setPanelState((state) =>
            state === SidePanelState.RECORDING ? SidePanelState.STOPPED : state,
          );
          // Update SessionCardList
          const result = await catchError(() => getSessionSummaries(tabId));
          if (result instanceof Error) {
            console.error(`[${tabId}]: Failed to getSessionSummaries:`, result);
            return;
          }
          console.debug(`[${tabId}]: Session updated:`, { sessionSummaries: result });
          setSessionSummaries(result);
        },
      );
      if (err instanceof Error) {
        console.error(`[${tabId}]: subscribeCaptureTerminatedEvent failed:`, err);
      }
    }
    // Initialize
    const initialize = async () => {
      const result = await catchError(() => getSessionSummaries(tabId));
      if (result instanceof Error) {
        console.error(`[${tabId}]: Failed to getSessionSummaries:`, result);
        notifyError({ title: "Failed to load the list.", error: result });
        return;
      }
      console.debug(`[${tabId}]: Session initialized:`, { sessionSummaries: result });
      setSessionSummaries(result);
    };
    void initialize();
    // notifyError does not change, and the effect runs only once anyway because of subscribedRef.
    // It is listed for the lint rule of the dependencies.
  }, [tabId, notifyError]);

  const [tabValue, setTabValue] = useState(0);
  const onChangeTab = (_event: SyntheticEvent, newValue: number) => {
    setTabValue(newValue);
  };

  const headerRef = useRef<HTMLElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  useEffect(() => {
    if (headerRef?.current) {
      const { height } = headerRef.current.getBoundingClientRect();
      setHeaderHeight(height);
    }
  }, [headerRef]);

  return (
    <Box sx={{ width: "100%", backgroundColor: "background.paper" }}>
      <AppBar ref={headerRef} position="fixed">
        <Toolbar>
          <Tabs sx={{ width: "100%" }} value={tabValue} onChange={onChangeTab} variant="fullWidth">
            <Tab
              label="Record"
              {...a11yProps(0)}
              sx={{ textTransform: "none", fontSize: "1.25rem" }}
            />
            <Tab
              label="Saved"
              {...a11yProps(1)}
              sx={{ textTransform: "none", fontSize: "1.25rem" }}
            />
          </Tabs>
        </Toolbar>
      </AppBar>
      <Box
        sx={{
          position: "fixed",
          top: "6px",
          right: "8px",
          zIndex: "calc(infinity)",
          display: panelState === "RECORDING" ? "block" : "none",
          backgroundColor: (theme) => theme.palette.recording,
          width: "10px",
          height: "10px",
          borderRadius: "50%",
        }}
      />
      <Toolbar />
      <Activity mode={tabValue === 0 ? "visible" : "hidden"}>
        <RecordPanel
          tabId={tabId}
          panelState={panelState}
          setPanelState={setPanelState}
          sessionSummaries={sessionSummaries}
          setSessionSummaries={setSessionSummaries}
          headerHeight={headerHeight}
          testId={testId}
        />
      </Activity>
      <Activity mode={tabValue === 1 ? "visible" : "hidden"}>
        <SessionPanel
          tabId={tabId}
          panelState={panelState}
          setPanelState={setPanelState}
          sessionSummaries={sessionSummaries}
          setSessionSummaries={setSessionSummaries}
          headerHeight={headerHeight}
          testId={testId}
        />
      </Activity>
    </Box>
  );
};

const SidePanel = ({ tabId, testId }: { tabId: number; testId?: string }) => {
  return (
    <SidePanelThemeProvider>
      <ErrorNotificationProvider>
        <SidePanelContent tabId={tabId} testId={testId} />
      </ErrorNotificationProvider>
    </SidePanelThemeProvider>
  );
};

export { SidePanel };
