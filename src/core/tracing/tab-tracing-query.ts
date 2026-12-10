/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import {
  type DebuggingStoppedEvent,
  type TabTracingStartedEvent,
  type TracingLifecycleEvent,
} from "@/core/tracing/tracing-event.ts";

export function isTabTracingTerminated(
  tracingLifecycleEvents: TracingLifecycleEvent[],
  tabId: number,
  at: string,
): boolean {
  const tabTracingStartedEvent = tracingLifecycleEvents.findLast(
    (e): e is TabTracingStartedEvent =>
      e.type === "TabTracingStarted" && e.tabId === tabId && e.recordedAt <= at,
  );
  if (tabTracingStartedEvent === undefined) {
    return false;
  }
  const eventsAfterStart = tracingLifecycleEvents.slice(
    tracingLifecycleEvents.indexOf(tabTracingStartedEvent) + 1,
  );
  const nextTracingIndex = eventsAfterStart.findIndex((e) => e.type === "TracingStarted");
  const eventsInTracing =
    nextTracingIndex < 0 ? eventsAfterStart : eventsAfterStart.slice(0, nextTracingIndex);

  const detachedByChrome = (t: number) =>
    eventsInTracing.find(
      (e): e is DebuggingStoppedEvent => e.type === "DebuggingStopped" && e.tabId === t,
    )?.detachedBy === "chrome";

  return (
    detachedByChrome(tabId) ||
    (tabTracingStartedEvent.openerTabId !== undefined &&
      detachedByChrome(tabTracingStartedEvent.openerTabId))
  );
}
