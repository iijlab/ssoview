/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import React from "react";
import type { SxProps, Theme } from "@mui/material";
// side-panel
import { formatRFC3339 } from "@/side-panel/session-card/format-rfc3339.ts";
// local
import type { SessionSummary } from "@/common/models/session-summary.ts";

interface SessionCardStyles {
  borderColor: string;
  borderStyle: string;
  borderWidth: string;
}

// Calculate styles from SessionSummary
//
// | (s.imported, s.captured) | borderStyle | borderWidth |
// | ------------------------ | ----------- | ----------- |
// | (false, true)            | solid       | 4px         |
// | (false, false)           | solid       | 2px         |
// | ~(true, true)~           | ~dashed~    | ~2px~       |
// | (true, false)            | dashed      | 2px         |
//
// | (s.status)    | borderColor  |
// | ------------- | ------------ |
// | (in_progress) | warning.main |
// | (succeeded)   | primary.main |
// | (failed)      | error.main   |
//
const setSessionCardStyles = (s: SessionSummary) => {
  // Typical successful combinations
  let styles: SessionCardStyles = {
    borderColor: "primary.main",
    borderStyle: "solid",
    borderWidth: "2px",
  };

  const changeStyles = {
    active: {
      borderWidth: "4px",
    },
    imported: {
      borderStyle: "dashed",
    },
    progress: {
      borderColor: "warning.main",
    },
    succeeded: {
      // place-holder
    },
    failed: {
      borderColor: "error.main",
    },
  };

  if (s.imported) {
    styles = { ...styles, ...changeStyles.imported };
  } else if (s.capturing) {
    styles = { ...styles, ...changeStyles.active };
  }

  switch (s.status) {
    case "in_progress":
      styles = { ...styles, ...changeStyles.progress };
      break;
    case "succeeded":
      styles = { ...styles, ...changeStyles.succeeded };
      break;
    case "failed":
      styles = { ...styles, ...changeStyles.failed };
      break;
    default:
    // DONOTHING
  }

  return styles;
};

interface SessionCardProps {
  tabId: number;
  sx: SxProps<Theme>;
  disabled: boolean;
  id: string;
  hostname: string;
  startTime: string;
  endTime: string;
  idp: string;
  status: string;
  alert: string;
  setSessionSummaries: React.Dispatch<React.SetStateAction<SessionSummary[]>>;
  testId?: string;
}

// The props that come from a SessionSummary. The parent passes the others.
type SessionCardSummaryProps = Omit<SessionCardProps, "tabId" | "setSessionSummaries">;

const sessionSummaryToCardProps = (s: SessionSummary): SessionCardSummaryProps => {
  return {
    sx: setSessionCardStyles(s),
    disabled: !s.imported && s.capturing,
    id: s.sessionId,
    hostname: s.sp ?? "",
    startTime: s.start != undefined ? formatRFC3339(s.start) : "",
    endTime: s.end != undefined ? formatRFC3339(s.end) : "",
    idp: s.idp ?? "",
    status: s.status ?? "",
    alert: s.warning[0] ?? "",
  };
};

export { sessionSummaryToCardProps };
export type { SessionCardStyles, SessionCardProps };
