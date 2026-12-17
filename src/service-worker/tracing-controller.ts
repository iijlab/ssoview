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
import { cancelResponseBody } from "@/service-worker/response-body-collector.ts";
import {
  registerTabTracingTerminatedHandler,
  startTabTracing,
  stopTabTracing,
} from "@/service-worker/tab-tracing-controller.ts";
import {
  startWebRequestRecording,
  stopWebRequestRecording,
} from "@/service-worker/web-request-interceptor.ts";
import { getOpenerTabId } from "@/shared/chrome-tabs.ts";

export function registerTracingTerminatedHandler(
  onTracingTerminated: (tabId: number) => Promise<void>,
): void {
  registerTabTracingTerminatedHandler(async (tabId, openerTabId) => {
    if (openerTabId !== undefined) {
      // A child tab ended. The tracing goes on with the tabs that remain.
      cancelResponseBody(tabId);
      return;
    }

    const recordedTabTracings = await getRecordedTabTracings();
    if (recordedTabTracings instanceof Error) {
      console.warn("Failed to get the recorded tab tracings:", { error: recordedTabTracings });
    } else {
      await stopChildTabTracings(recordedTabTracings);
    }

    const endError = await endTracing();
    if (endError) {
      console.warn("Failed to save the tracing stopped event:", { error: endError });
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
  await releaseStrayPredictedAttaches();

  const saveError = await saveTracingLifecycleEvent(newTracingStartedEvent());
  if (saveError) {
    return saveError;
  }

  startWebRequestRecording(tabId);
  const startError = await startTabTracing(tabId);
  if (startError) {
    const endError = await endTracing();
    if (endError) {
      console.warn("Failed to save the tracing stopped event:", { error: endError });
    }
    return startError;
  }
}

// A restart of the service worker drops the listeners, and the tracing goes on.
export async function resumeWebRequestRecording(): Promise<void> {
  const tracing = await isTracing();
  if (tracing instanceof Error) {
    console.warn("Failed to tell whether tracing is in progress:", { error: tracing });
    return;
  } else if (!tracing) {
    return;
  }

  const recordedTabTracings = await getRecordedTabTracings();
  if (recordedTabTracings instanceof Error) {
    console.warn("Failed to get the recorded tab tracings:", { error: recordedTabTracings });
    return;
  }
  const parentTabTracing = recordedTabTracings.find((t) => t.openerTabId === undefined);
  if (parentTabTracing !== undefined) {
    startWebRequestRecording(parentTabTracing.tabId);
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
      return await endTracing();
    }
  }
}

type CreatedTab =
  { type: "traced" } | { type: "childTab"; parentTabId: number } | { type: "other" };

export async function traceOrReleaseCreatedTab(
  tabId: number,
  openerTabId: number | undefined,
): Promise<void | Error> {
  const recordedTabTracings = await getRecordedTabTracings();
  const createdTab =
    recordedTabTracings instanceof Error
      ? recordedTabTracings
      : await getCreatedTab(recordedTabTracings, tabId, openerTabId);
  if (!(createdTab instanceof Error)) {
    if (createdTab.type === "traced") {
      return;
    } else if (createdTab.type === "childTab") {
      return await startTabTracing(tabId, createdTab.parentTabId);
    }
  }

  await releasePredictedAttach(tabId);
  return createdTab instanceof Error ? createdTab : undefined;
}

export async function isTabToCapture(tabId: number): Promise<boolean | Error> {
  const recordedTabTracings = await getRecordedTabTracings();
  if (recordedTabTracings instanceof Error) {
    return recordedTabTracings;
  } else if (recordedTabTracings.some((t) => t.tabId === tabId)) {
    return true;
  }

  const openerTabId = await getOpenerTabId(tabId);
  if (openerTabId instanceof Error) {
    return openerTabId;
  }
  const createdTab = await getCreatedTab(recordedTabTracings, tabId, openerTabId);
  if (createdTab instanceof Error) {
    return createdTab;
  }
  return createdTab.type !== "other";
}

export async function releaseIfStillNotToCapture(tabId: number): Promise<void | Error> {
  const tabToCapture = await isTabToCapture(tabId);
  if (tabToCapture instanceof Error) {
    return tabToCapture;
  } else if (!tabToCapture) {
    await releasePredictedAttach(tabId);
  }
}

async function getCreatedTab(
  recordedTabTracings: RecordedTabTracing[],
  tabId: number,
  openerTabId: number | undefined,
): Promise<CreatedTab | Error> {
  if (recordedTabTracings.some((t) => t.tabId === tabId)) {
    return { type: "traced" };
  }
  const openerIsParentTab = recordedTabTracings.some(
    (t) => t.tabId === openerTabId && t.openerTabId === undefined,
  );
  if (openerTabId === undefined || !openerIsParentTab) {
    return { type: "other" };
  }

  // The record alone is not enough. When Chrome detached the parent tab's debugger and its stop was
  // not saved, the tracing is over although the record says otherwise.
  const tracedTabIds = await getTracedTabIds();
  if (tracedTabIds instanceof Error) {
    return tracedTabIds;
  }
  return tracedTabIds.includes(openerTabId)
    ? { type: "childTab", parentTabId: openerTabId }
    : { type: "other" };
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

  const endError = await endTracing();
  if (endError) {
    return new Error("Failed to save the tracing stopped event", { cause: endError });
  }
}

async function endTracing(): Promise<void | Error> {
  stopWebRequestRecording();
  const saveError = await saveTracingLifecycleEvent(newTracingStoppedEvent());
  await releaseStrayPredictedAttaches();
  return saveError;
}

async function releasePredictedAttach(tabId: number): Promise<void> {
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    // chrome.debugger.detach() fails when this extension is not attached, the usual case.
  }
}

async function releaseStrayPredictedAttaches(): Promise<void> {
  let targets: chrome.debugger.TargetInfo[];
  try {
    targets = await chrome.debugger.getTargets();
  } catch (err) {
    console.warn("Failed to get debugger targets:", { error: err });
    return;
  }
  for (const { attached, tabId } of targets) {
    if (attached && tabId !== undefined) {
      await releasePredictedAttach(tabId);
    }
  }
}
