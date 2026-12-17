/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { publishSsoFlowUpdatedEvent } from "@/application/sso-flow-updated-event.ts";
import { registerStartTracingCommandHandler } from "@/application/start-tracing-command.ts";
import { registerStopTracingCommandHandler } from "@/application/stop-tracing-command.ts";
import { publishTracingTerminatedEvent } from "@/application/tracing-terminated-event.ts";
import { type HttpRequest, type HttpResponse } from "@/core/http/http-message.ts";
import { ingestHttpRequestForSaml, ingestHttpResponseForSaml } from "@/core/sso/saml-ingestor.ts";
import { getRecordedTabTracings } from "@/core/tracing/tracing-state-query.ts";
import { BadgeColor, hideBadge, showBadge } from "@/service-worker/action-icon.ts";
import { registerDevCommands } from "@/service-worker/dev-commands.ts";
import { registerHttpInterceptionHandlers } from "@/service-worker/http-message-interceptor.ts";
import { registerResponseBodyHandlers } from "@/service-worker/response-body-collector.ts";
import {
  registerSidePanelCloseHandler,
  registerSidePanelOpenHandler,
} from "@/service-worker/side-panel.ts";
import { registerMaxTabIdRecorder } from "@/service-worker/max-tab-id-recorder.ts";
import { registerWebRequestHandlers } from "@/service-worker/web-request-interceptor.ts";
import { runTracingControl } from "@/service-worker/tracing-control-serializer.ts";
import {
  isTabToCapture,
  registerTracingTerminatedHandler,
  releaseIfStillNotToCapture,
  resumeWebRequestRecording,
  traceOrReleaseCreatedTab,
  startTracing,
  stopTracing,
} from "@/service-worker/tracing-controller.ts";

function init() {
  registerStartTracingCommandHandler((tabId) =>
    runTracingControl(() => handleStartTracingCommand(tabId)),
  );
  registerStopTracingCommandHandler((tabId) =>
    runTracingControl(() => handleStopTracingCommand(tabId)),
  );

  registerHttpInterceptionHandlers(handleHttpRequestIntercepted, handleHttpResponseIntercepted, {
    isTabToCapture: async (tabId) => {
      const tabToCapture = await isTabToCapture(tabId);
      if (tabToCapture instanceof Error) {
        console.warn("Failed to decide whether to capture the tab:", {
          tabId,
          error: tabToCapture,
        });
        return false;
      }
      return tabToCapture;
    },
    onTabNotToCapture: (tabId) =>
      runTracingControl(async () => {
        const releaseError = await releaseIfStillNotToCapture(tabId);
        if (releaseError) {
          console.warn("Failed to release the tab:", { tabId, error: releaseError });
        }
      }),
  });

  registerWebRequestHandlers(handleHttpRequestIntercepted, handleHttpResponseIntercepted);
  registerResponseBodyHandlers();
  runTracingControl(resumeWebRequestRecording).catch((err) => {
    console.error("Unexpected error in resuming webRequest recording:", { error: err });
  });

  registerMaxTabIdRecorder();

  registerTracingTerminatedHandler(async (tabId) => {
    hideBadge();

    const publishError = await publishTracingTerminatedEvent(tabId);
    if (publishError) {
      console.warn("Failed to publish tracing terminated event:", publishError);
    }
  });

  registerSidePanelOpenHandler();
  registerSidePanelCloseHandler((tabId) =>
    runTracingControl(async () => {
      const recordedTabTracings = await getRecordedTabTracings();
      if (recordedTabTracings instanceof Error) {
        console.warn("Failed to get tab tracing state:", recordedTabTracings);
      } else if (
        recordedTabTracings.some((t) => t.tabId === tabId && t.openerTabId === undefined)
      ) {
        const stopError = await handleStopTracingCommand(tabId);
        if (stopError) {
          console.warn("Failed to stop tracing:", stopError);
        }
      }
    }),
  );

  chrome.tabs.onCreated.addListener((tab) => {
    const { id: tabId, openerTabId } = tab;
    if (tabId === undefined) {
      return;
    }
    runTracingControl(async () => {
      const traceError = await traceOrReleaseCreatedTab(tabId, openerTabId);
      if (traceError) {
        console.warn("Failed to handle the created tab:", { tabId, error: traceError });
      }
    }).catch((err) => {
      console.error("Unexpected error in tabs.onCreated event:", { error: err });
    });
  });

  if (import.meta.env.MODE === "development") {
    registerDevCommands();
  }
}

async function handleHttpRequestIntercepted(
  tabId: number,
  httpRequest: HttpRequest,
): Promise<void> {
  const ssoTraceId = await ingestHttpRequestForSaml(httpRequest);
  if (ssoTraceId instanceof Error) {
    console.warn("Failed to process HTTP request:", ssoTraceId);
  } else if (ssoTraceId !== undefined) {
    const publishError = await publishSsoFlowUpdatedEvent(tabId, ssoTraceId);
    if (publishError) {
      console.warn("Failed to publish SSO flow updated event:", publishError);
    }
  }
}

async function handleHttpResponseIntercepted(
  tabId: number,
  httpResponse: HttpResponse,
  pairedHttpRequest: HttpRequest,
): Promise<void> {
  const ssoTraceId = await ingestHttpResponseForSaml(httpResponse, pairedHttpRequest);
  if (ssoTraceId instanceof Error) {
    console.warn("Failed to process HTTP response:", ssoTraceId);
  } else if (ssoTraceId !== undefined) {
    const publishError = await publishSsoFlowUpdatedEvent(tabId, ssoTraceId);
    if (publishError) {
      console.warn("Failed to publish SSO flow updated event:", publishError);
    }
  }
}

async function handleStartTracingCommand(tabId: number): Promise<void | Error> {
  const startError = await startTracing(tabId);
  if (startError) {
    return startError;
  }

  showBadge("REC", BadgeColor.REC_TEXT, BadgeColor.REC_BACKGROUND);
}

async function handleStopTracingCommand(tabId: number): Promise<void | Error> {
  const stopError = await stopTracing(tabId);
  if (stopError) {
    return stopError;
  }

  hideBadge();
}

init();
