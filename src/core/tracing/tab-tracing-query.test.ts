/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { isTabTracingTerminated } from "@/core/tracing/tab-tracing-query.ts";
import { type TracingLifecycleEvent } from "@/core/tracing/tracing-event.ts";

const parentTabId = 1;
const childTabId = 2;

type TracingLifecycleEventContent = TracingLifecycleEvent extends infer E
  ? E extends TracingLifecycleEvent
    ? Omit<E, "id" | "recordedAt">
    : never
  : never;

function makeEvents(...events: TracingLifecycleEventContent[]): TracingLifecycleEvent[] {
  return events.map(
    (e, i) =>
      ({
        ...e,
        id: `event-${String(i).padStart(2, "0")}`,
        recordedAt: atSecond(i),
      }) as TracingLifecycleEvent,
  );
}

function atSecond(second: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
}

const startParent = [
  { type: "TracingStarted" },
  { type: "TabTracingStarted", tabId: parentTabId },
  { type: "DebuggingStarted", tabId: parentTabId },
] as const;

const startChild = [
  { type: "TabTracingStarted", tabId: childTabId, openerTabId: parentTabId },
  { type: "DebuggingStarted", tabId: childTabId },
] as const;

describe("isTabTracingTerminated", () => {
  it("is false while the tab tracing goes on", () => {
    const events = makeEvents(...startParent);

    expect(isTabTracingTerminated(events, parentTabId, atSecond(3))).toBe(false);
  });

  it("is false when SSOView stopped the tab", () => {
    const events = makeEvents(
      ...startParent,
      { type: "DebuggingStopped", tabId: parentTabId, detachedBy: "self" },
      { type: "TabTracingStopped", tabId: parentTabId },
      { type: "TracingStopped" },
    );

    expect(isTabTracingTerminated(events, parentTabId, atSecond(3))).toBe(false);
  });

  it("is true when Chrome detached the tab", () => {
    const events = makeEvents(
      ...startParent,
      {
        type: "DebuggingStopped",
        tabId: parentTabId,
        detachedBy: "chrome",
        detachReason: "target_closed",
      },
      { type: "TabTracingStopped", tabId: parentTabId },
      { type: "TracingStopped" },
    );

    expect(isTabTracingTerminated(events, parentTabId, atSecond(3))).toBe(true);
  });

  it("is false when the tab tracing at the time did not start", () => {
    const events = makeEvents(...startParent);

    expect(isTabTracingTerminated(events, childTabId, atSecond(3))).toBe(false);
  });

  it("is true for a child tab that Chrome detached while the tracing goes on", () => {
    const events = makeEvents(...startParent, ...startChild, {
      type: "DebuggingStopped",
      tabId: childTabId,
      detachedBy: "chrome",
      detachReason: "target_closed",
    });

    expect(isTabTracingTerminated(events, childTabId, atSecond(5))).toBe(true);
    expect(isTabTracingTerminated(events, parentTabId, atSecond(5))).toBe(false);
  });

  it("is true for a child tab that SSOView stopped after Chrome detached the parent tab", () => {
    const events = makeEvents(
      ...startParent,
      ...startChild,
      {
        type: "DebuggingStopped",
        tabId: parentTabId,
        detachedBy: "chrome",
        detachReason: "target_closed",
      },
      { type: "TabTracingStopped", tabId: parentTabId },
      { type: "DebuggingStopped", tabId: childTabId, detachedBy: "self" },
      { type: "TabTracingStopped", tabId: childTabId },
      { type: "TracingStopped" },
    );

    expect(isTabTracingTerminated(events, childTabId, atSecond(5))).toBe(true);
  });

  it("is true for a child tab whose stop was recorded before Chrome detached the closed parent tab", () => {
    // Closing the parent tab closes its side panel first, which stops the tracing before onDetach.
    const events = makeEvents(
      ...startParent,
      ...startChild,
      { type: "DebuggingStopped", tabId: childTabId, detachedBy: "self" },
      { type: "TabTracingStopped", tabId: childTabId },
      { type: "TabTracingStopped", tabId: parentTabId },
      { type: "TracingStopped" },
      {
        type: "DebuggingStopped",
        tabId: parentTabId,
        detachedBy: "chrome",
        detachReason: "target_closed",
      },
    );

    expect(isTabTracingTerminated(events, childTabId, atSecond(5))).toBe(true);
  });

  it("is false for a child tab when the user stopped the tracing", () => {
    const events = makeEvents(
      ...startParent,
      ...startChild,
      { type: "DebuggingStopped", tabId: childTabId, detachedBy: "self" },
      { type: "TabTracingStopped", tabId: childTabId },
      { type: "DebuggingStopped", tabId: parentTabId, detachedBy: "self" },
      { type: "TabTracingStopped", tabId: parentTabId },
      { type: "TracingStopped" },
    );

    expect(isTabTracingTerminated(events, childTabId, atSecond(5))).toBe(false);
  });

  it("looks only at the tab tracing running at the time", () => {
    const events = makeEvents(
      ...startParent,
      { type: "DebuggingStopped", tabId: parentTabId, detachedBy: "self" },
      { type: "TabTracingStopped", tabId: parentTabId },
      { type: "TracingStopped" },
      ...startParent,
      {
        type: "DebuggingStopped",
        tabId: parentTabId,
        detachedBy: "chrome",
        detachReason: "target_closed",
      },
    );

    expect(isTabTracingTerminated(events, parentTabId, atSecond(3))).toBe(false);
    expect(isTabTracingTerminated(events, parentTabId, atSecond(9))).toBe(true);
  });

  it("is true for a request that the predicted attach captured before the child tab's start", () => {
    const events = makeEvents(...startParent, ...startChild, {
      type: "DebuggingStopped",
      tabId: childTabId,
      detachedBy: "chrome",
      detachReason: "target_closed",
    });

    expect(isTabTracingTerminated(events, childTabId, "2026-01-01T00:00:02.500Z")).toBe(true);
  });

  it("does not take a child tab's start in the next tracing for a request before it", () => {
    const events = makeEvents(
      ...startParent,
      { type: "TracingStopped" },
      ...startParent,
      ...startChild,
      {
        type: "DebuggingStopped",
        tabId: childTabId,
        detachedBy: "chrome",
        detachReason: "target_closed",
      },
    );

    expect(isTabTracingTerminated(events, childTabId, "2026-01-01T00:00:02.500Z")).toBe(false);
  });

  it("does not look into the next tracing when the stop of the tab was not recorded", () => {
    const events = makeEvents(...startParent, { type: "TracingStopped" }, ...startParent, {
      type: "DebuggingStopped",
      tabId: parentTabId,
      detachedBy: "chrome",
      detachReason: "target_closed",
    });

    expect(isTabTracingTerminated(events, parentTabId, atSecond(3))).toBe(false);
    expect(isTabTracingTerminated(events, parentTabId, atSecond(7))).toBe(true);
  });
});
