/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import {
  newTabTracingStartedEvent,
  newTabTracingStoppedEvent,
} from "@/core/tracing/tracing-event.ts";
import { saveTracingLifecycleEvent } from "@/core/tracing/tracing-event-repository.ts";
import { getRecordedTabTracings } from "@/core/tracing/tracing-state-query.ts";
import {
  registerDebuggingTerminatedHandler,
  startChildTabDebugging,
  startDebugging,
  stopDebugging,
} from "@/service-worker/debugging-controller.ts";

export function registerTabTracingTerminatedHandler(
  onTabTracingTerminated: (tabId: number, openerTabId: number | undefined) => Promise<void>,
): void {
  registerDebuggingTerminatedHandler(async (tabId) => {
    const recordedTabTracings = await getRecordedTabTracings();
    let openerTabId: number | undefined;
    if (recordedTabTracings instanceof Error) {
      console.warn("Failed to get the recorded tab tracings:", { error: recordedTabTracings });
    } else {
      const recordedTabTracing = recordedTabTracings.find((t) => t.tabId === tabId);
      if (recordedTabTracing === undefined) {
        return;
      }
      openerTabId = recordedTabTracing.openerTabId;
    }

    const saveError = await saveTracingLifecycleEvent(newTabTracingStoppedEvent(tabId));
    if (saveError) {
      console.warn("Failed to save the tab tracing stopped event:", { error: saveError });
    }

    await onTabTracingTerminated(tabId, openerTabId);
  });
}

export async function startTabTracing(tabId: number, openerTabId?: number): Promise<void | Error> {
  const saveError = await saveTracingLifecycleEvent(newTabTracingStartedEvent(tabId, openerTabId));
  if (saveError) {
    return saveError;
  }

  const startError =
    openerTabId === undefined ? await startDebugging(tabId) : await startChildTabDebugging(tabId);
  if (startError) {
    const saveError = await saveTracingLifecycleEvent(newTabTracingStoppedEvent(tabId));
    if (saveError) {
      console.warn("Failed to save the tab tracing stopped event:", { error: saveError });
    }
    return startError;
  }
}

export async function stopTabTracing(tabId: number): Promise<void | Error> {
  const stopError = await stopDebugging(tabId);
  if (stopError) {
    return stopError;
  }

  const saveError = await saveTracingLifecycleEvent(newTabTracingStoppedEvent(tabId));
  if (saveError) {
    return new Error("Failed to save the tab tracing stopped event", { cause: saveError });
  }
}
