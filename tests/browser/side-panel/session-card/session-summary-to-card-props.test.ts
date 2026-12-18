/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import {
  type SessionCardStyles,
  sessionSummaryToCardProps,
} from "@/side-panel/session-card/session-summary-to-card-props.ts";

import { describe, expect, test } from "vitest";

import { testSessionSummaries as sessions } from "@/tests/browser/lib/test-session-summaries.ts";

describe("sessionSummaryToCardProps", () => {
  test("sessions: (captured, true, in_progress)", async () => {
    const sx = sessionSummaryToCardProps(sessions[0]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("warning.main");
    expect(sx.borderStyle).toBe("solid");
    expect(sx.borderWidth).toBe("4px");
  });
  test("sessions: (captured, true, succeeded)", async () => {
    const sx = sessionSummaryToCardProps(sessions[1]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("primary.main");
    expect(sx.borderStyle).toBe("solid");
    expect(sx.borderWidth).toBe("4px");
  });
  test("sessions: (captured, true, failed)", async () => {
    const sx = sessionSummaryToCardProps(sessions[2]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("error.main");
    expect(sx.borderStyle).toBe("solid");
    expect(sx.borderWidth).toBe("4px");
  });

  test("sessions: (captured, false, in_succeeded)", async () => {
    const sx = sessionSummaryToCardProps(sessions[3]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("warning.main");
    expect(sx.borderStyle).toBe("solid");
    expect(sx.borderWidth).toBe("2px");
  });
  test("sessions: (captured, false, succeeded)", async () => {
    const sx = sessionSummaryToCardProps(sessions[4]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("primary.main");
    expect(sx.borderStyle).toBe("solid");
    expect(sx.borderWidth).toBe("2px");
  });
  test("sessions: (captured, false, failed)", async () => {
    const sx = sessionSummaryToCardProps(sessions[5]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("error.main");
    expect(sx.borderStyle).toBe("solid");
    expect(sx.borderWidth).toBe("2px");
  });

  test("sessions: (imported, false, in_succeeded)", async () => {
    const sx = sessionSummaryToCardProps(sessions[6]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("warning.main");
    expect(sx.borderStyle).toBe("dashed");
    expect(sx.borderWidth).toBe("2px");
  });
  test("sessions: (imported, false, succeeded)", async () => {
    const sx = sessionSummaryToCardProps(sessions[7]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("primary.main");
    expect(sx.borderStyle).toBe("dashed");
    expect(sx.borderWidth).toBe("2px");
  });
  test("sessions: (imported, false, failed)", async () => {
    const sx = sessionSummaryToCardProps(sessions[8]!).sx as SessionCardStyles;
    expect(sx.borderColor).toBe("error.main");
    expect(sx.borderStyle).toBe("dashed");
    expect(sx.borderWidth).toBe("2px");
  });
});
