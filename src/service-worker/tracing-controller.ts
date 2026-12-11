/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { newTracingStartedEvent, newTracingStoppedEvent } from "@/core/tracing/tracing-event.ts";
import { saveTracingLifecycleEvent } from "@/core/tracing/tracing-event-repository.ts";
import {
  getOngoingTracingSessionId,
  getRecordedTabTracings,
  getTracedTabIds,
  isTracing,
  type RecordedTabTracing,
} from "@/core/tracing/tracing-state-query.ts";
import {
  registerTabTracingTerminatedHandler,
  startTabTracing,
  stopTabTracing,
} from "@/service-worker/tab-tracing-controller.ts";

export function registerTracingTerminatedHandler(
  onTracingTerminated: (tabId: number) => Promise<void>,
): void {
  registerTabTracingTerminatedHandler(async (tabId, openerTabId) => {
    if (openerTabId !== undefined) {
      // A child tab ended. The tracing goes on with the tabs that remain.
      return;
    }

    const recordedTabTracings = await getRecordedTabTracings();
    if (recordedTabTracings instanceof Error) {
      console.warn("Failed to get the recorded tab tracings:", { error: recordedTabTracings });
    } else {
      await stopChildTabTracings(recordedTabTracings);
    }

    const saveError = await saveTracingLifecycleEvent(newTracingStoppedEvent());
    if (saveError) {
      console.warn("Failed to save the tracing stopped event:", { error: saveError });
    }

    await onTracingTerminated(tabId);
  });
}

export async function startTracing(tabId: number): Promise<void | Error> {
  const closeError = await closeStaleTracing();
  if (closeError) {
    return closeError;
  }

  const tracing = await isTracing();
  if (tracing instanceof Error) {
    return tracing;
  } else if (tracing) {
    console.info("Tracing already in progress");
    return;
  }

  const saveError = await saveTracingLifecycleEvent(newTracingStartedEvent());
  if (saveError) {
    return saveError;
  }

  const startError = await startTabTracing(tabId);
  if (startError) {
    const saveError = await saveTracingLifecycleEvent(newTracingStoppedEvent());
    if (saveError) {
      console.warn("Failed to save the tracing stopped event:", { error: saveError });
    }
    return startError;
  }
}

async function closeStaleTracing(): Promise<void | Error> {
  const tracingSessionId = await getOngoingTracingSessionId();
  if (tracingSessionId instanceof Error) {
    return tracingSessionId;
  }

  if (tracingSessionId !== undefined) {
    const tracedTabIds = await getTracedTabIds();
    if (tracedTabIds instanceof Error) {
      return tracedTabIds;
    }

    if (tracedTabIds.length === 0) {
      // No tab is being traced, so the tracing is stale. Write the stop event that went missing.
      return await saveTracingLifecycleEvent(newTracingStoppedEvent());
    }
  }
}

/**
 * Starts tracing a tab that the parent tab opened. A tab that another child opened, or that
 * an untraced tab opened, is left alone.
 */
export async function startChildTabTracing(
  tabId: number,
  openerTabId: number,
): Promise<void | Error> {
  const recordedTabTracings = await getRecordedTabTracings();
  if (recordedTabTracings instanceof Error) {
    return recordedTabTracings;
  }

  const openerIsParentTab = recordedTabTracings.some(
    (t) => t.tabId === openerTabId && t.openerTabId === undefined,
  );
  const alreadyRecorded = recordedTabTracings.some((t) => t.tabId === tabId);
  if (!openerIsParentTab || alreadyRecorded) {
    return;
  }

  // The record alone is not enough. When Chrome detached the parent tab's debugger and its stop was
  // not saved, the tracing is over although the record says otherwise.
  const tracedTabIds = await getTracedTabIds();
  if (tracedTabIds instanceof Error) {
    return tracedTabIds;
  } else if (!tracedTabIds.includes(openerTabId)) {
    return;
  }

  return await startTabTracing(tabId, openerTabId);
}

// Stops every given tab tracing other than the parent tab's. A failure is logged and the rest
// still stop, so that no debugger is left attached once the tracing ends.
async function stopChildTabTracings(recordedTabTracings: RecordedTabTracing[]): Promise<void> {
  for (const { tabId, openerTabId } of recordedTabTracings) {
    if (openerTabId === undefined) {
      continue;
    }
    const stopError = await stopTabTracing(tabId);
    if (stopError) {
      console.warn("Failed to stop tracing the child tab:", { tabId, error: stopError });
    }
  }
}

export async function stopTracing(tabId: number): Promise<void | Error> {
  const recordedTabTracings = await getRecordedTabTracings();
  if (recordedTabTracings instanceof Error) {
    return recordedTabTracings;
  }
  const parentTabRecorded = recordedTabTracings.some(
    (t) => t.tabId === tabId && t.openerTabId === undefined,
  );
  if (!parentTabRecorded) {
    return new Error("The tab is not being traced");
  }

  await stopChildTabTracings(recordedTabTracings);

  const stopError = await stopTabTracing(tabId);
  if (stopError) {
    return stopError;
  }

  const saveError = await saveTracingLifecycleEvent(newTracingStoppedEvent());
  if (saveError) {
    return new Error("Failed to save the tracing stopped event", { cause: saveError });
  }
}
