/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import {
  newDebuggingStartedEvent,
  newDebuggingStoppedEvent,
} from "@/core/tracing/tracing-event.ts";
import { saveTracingLifecycleEvent } from "@/core/tracing/tracing-event-repository.ts";
import { runTracingControl } from "@/service-worker/tracing-control-serializer.ts";
import {
  debuggerProtocolVersion,
  documentRequestPatterns,
  isAttached,
} from "@/shared/chrome-debugger.ts";

export function registerDebuggingTerminatedHandler(
  onDebuggingTerminated: (tabId: number) => Promise<void>,
): void {
  // Event fired when debugger is detached by Chrome.
  // Not fired when chrome.debugger.detach() is called.
  chrome.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId === undefined) {
      console.warn("Unexpected debuggee without tab ID:", { source, reason });
      return;
    }

    const tabId = source.tabId;
    runTracingControl(async () => {
      const saveError = await saveTracingLifecycleEvent(newDebuggingStoppedEvent(tabId, reason));
      if (saveError) {
        console.warn("Failed to save the debugging stopped event:", { error: saveError });
      }

      await onDebuggingTerminated(tabId);
    }).catch((err) => {
      console.error("Unexpected error in debugger.onDetach event:", { error: err });
    });
  });
}

export async function startDebugging(tabId: number): Promise<void | Error> {
  return (await attachToParentTab(tabId)) ?? (await saveDebuggingStarted(tabId));
}

export async function startChildTabDebugging(tabId: number): Promise<void | Error> {
  const attachError = await attachToChildTab(tabId);
  if (attachError) {
    return attachError;
  }

  enableNetwork(tabId);
  return await saveDebuggingStarted(tabId);
}

async function saveDebuggingStarted(tabId: number): Promise<void | Error> {
  const saveError = await saveTracingLifecycleEvent(newDebuggingStartedEvent(tabId));
  if (saveError) {
    await detachAfterFailedStart(tabId);
    return saveError;
  }
}

async function attachToParentTab(tabId: number): Promise<void | Error> {
  const attached = await isAttached(tabId);
  if (attached instanceof Error) {
    return attached;
  } else if (attached) {
    return new Error("Debugging already started");
  }

  const attachError = await attachToTab(tabId);
  if (attachError) {
    return attachError;
  }

  const enableError = (await enableFetch(tabId)) ?? (await enablePageForPredictedAttach(tabId));
  if (enableError) {
    await detachAfterFailedStart(tabId);
    return enableError;
  }
}

// Whether the debugger is attached does not tell SSOView's attachment from another client's, such
// as DevTools, which can attach alongside. Only an attachment of this extension takes
// Fetch.enable, and the attach fails only when this extension is attached, so a passing
// Fetch.enable takes the child tab over.
async function attachToChildTab(tabId: number): Promise<void | Error> {
  const attached = await isAttached(tabId);
  if (attached instanceof Error) {
    return attached;
  }

  if (attached) {
    const enableFetchError = await enableFetch(tabId);
    return enableFetchError
      ? new Error("Another debugger is attached", { cause: enableFetchError })
      : undefined;
  }

  const attachError = await attachToTab(tabId);
  const enableFetchError = await enableFetch(tabId);
  if (!enableFetchError) {
    return;
  }
  if (!attachError) {
    await detachAfterFailedStart(tabId);
  }
  return attachError ?? enableFetchError;
}

async function detachAfterFailedStart(tabId: number): Promise<void> {
  const detachError = await detachFromTab(tabId);
  if (detachError) {
    console.warn("Failed to detach from tab:", detachError);
  }
}

export async function stopDebugging(tabId: number): Promise<void | Error> {
  const attached = await isAttached(tabId);
  if (attached instanceof Error) {
    return attached;
  } else if (!attached) {
    return;
  }

  const detachError = await detachFromTab(tabId);
  if (detachError) {
    return new Error("Failed to detach from tab", { cause: detachError });
  }

  const saveError = await saveTracingLifecycleEvent(newDebuggingStoppedEvent(tabId));
  if (saveError) {
    return new Error("Failed to save the debugging stopped event", { cause: saveError });
  }
}

async function attachToTab(tabId: number): Promise<void | Error> {
  try {
    await chrome.debugger.attach({ tabId }, debuggerProtocolVersion);
  } catch (err) {
    return new Error("Failed to attach to debugger", { cause: err });
  }
}

async function detachFromTab(tabId: number): Promise<void | Error> {
  try {
    await chrome.debugger.detach({ tabId });
  } catch (err) {
    return new Error("Failed to detach from debugger", { cause: err });
  }
}

async function enableFetch(tabId: number): Promise<void | Error> {
  try {
    await chrome.debugger.sendCommand({ tabId }, "Fetch.enable", {
      patterns: documentRequestPatterns,
    });
  } catch (err) {
    return new Error("Failed to enable fetch", { cause: err });
  }
}

// Chrome holds the answer during a navigation, and Fetch pauses the next navigation until the
// recordings before it, which wait for the tracing control, are done. This runs in the tracing
// control, so waiting for the answer could stop all of them.
function enableNetwork(tabId: number): void {
  chrome.debugger.sendCommand({ tabId }, "Network.enable").catch((err) => {
    console.debug("Failed to enable network:", { tabId, error: err });
  });
}

async function enablePageForPredictedAttach(tabId: number): Promise<void | Error> {
  try {
    await chrome.debugger.sendCommand({ tabId }, "Page.enable");
  } catch (err) {
    return new Error("Failed to enable page", { cause: err });
  }
}
