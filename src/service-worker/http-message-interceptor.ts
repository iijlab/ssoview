/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import {
  type HttpRequest,
  type HttpResponse,
  isRedirectStatusCode,
  newHttpRequest,
  newHttpResponse,
} from "@/core/http/http-message.ts";
import { findHttpRequestByFetchRequestId } from "@/core/http/http-message-repository.ts";
import { getOngoingTracingSessionId } from "@/core/tracing/tracing-state-query.ts";
import {
  getWebRequestRecording,
  cedeRequestToFetch,
} from "@/service-worker/web-request-interceptor.ts";
import { isObject } from "@/shared/type-guard.ts";

export type CaptureTarget = {
  isTabToCapture: (tabId: number) => Promise<boolean>;
  onTabNotToCapture: (tabId: number) => Promise<void>;
};

export function registerHttpInterceptionHandlers(
  onHttpRequestIntercepted: (tabId: number, httpRequest: HttpRequest) => Promise<void>,
  onHttpResponseIntercepted: (
    tabId: number,
    httpResponse: HttpResponse,
    pairedHttpRequest: HttpRequest,
  ) => Promise<void>,
  captureTarget: CaptureTarget,
): void {
  chrome.debugger.onEvent.addListener(
    onFetchRequestPausedEvent
      .bind(null, onHttpRequestIntercepted)
      .bind(null, onHttpResponseIntercepted)
      .bind(null, captureTarget),
  );
}

function onFetchRequestPausedEvent(
  onHttpRequestIntercepted: (tabId: number, httpRequest: HttpRequest) => Promise<void>,
  onHttpResponseIntercepted: (
    tabId: number,
    httpResponse: HttpResponse,
    pairedHttpRequest: HttpRequest,
  ) => Promise<void>,
  captureTarget: CaptureTarget,
  source: chrome.debugger.Debuggee,
  method: string,
  params?: object,
): void {
  if (method !== "Fetch.requestPaused") {
    return;
  }

  if (source.tabId === undefined || !isRequestPausedEvent(params)) {
    console.warn("Unexpected Fetch.requestPaused parameters:", { source, method, params });
    // NOTE: Returning here without calling Fetch.continueRequest/Response may cause the request
    // to stall. However, there's nothing we can do with unexpected arguments, so we accept this
    // behavior.
    return;
  }

  const tabId = source.tabId;
  const requestPausedEvent = params;
  // Both run before any await, so that they hold for the order in which the events arrived.
  if (!requestPausedEvent.responseStatusCode) {
    cedeRequestToFetch(tabId, requestPausedEvent.request.method, requestPausedEvent.request.url);
  }
  const webRequestRecording = getWebRequestRecording(tabId);

  (async () => {
    const isHttpUrl = requestPausedEvent.request.url.startsWith("http");

    const ongoingTracingSessionId = await getOngoingTracingSessionId();
    if (ongoingTracingSessionId instanceof Error) {
      console.warn("Failed to get ongoing tracing session:", ongoingTracingSessionId);
    } else if (!ongoingTracingSessionId) {
      console.warn("No ongoing tracing session, skipping the HTTP message:", { tabId });
    }
    const tabToCapture = await captureTarget.isTabToCapture(tabId);
    const tracingSessionId =
      ongoingTracingSessionId instanceof Error || !tabToCapture
        ? undefined
        : ongoingTracingSessionId;

    // Determine request or response stage based on the presence of status code
    if (!requestPausedEvent.responseStatusCode) {
      if (isHttpUrl && tracingSessionId) {
        await webRequestRecording;
        await onHttpRequestIntercepted(
          tabId,
          newHttpRequest(tracingSessionId, tabId, requestPausedEvent),
        );
      }

      try {
        await chrome.debugger.sendCommand(source, "Fetch.continueRequest", {
          requestId: requestPausedEvent.requestId,
          interceptResponse: true,
        });
      } catch (err) {
        console.error("Failed to send Fetch.continueRequest command:", err);
      }
      if (!tabToCapture) {
        await captureTarget.onTabNotToCapture(tabId);
      }
    } else {
      if (isHttpUrl && tracingSessionId) {
        await webRequestRecording;
        const pairedHttpRequest = await findHttpRequestByFetchRequestId(
          tracingSessionId,
          tabId,
          requestPausedEvent.requestId,
        );
        if (pairedHttpRequest instanceof Error) {
          console.warn("Failed to find the paired request:", pairedHttpRequest);
        } else if (!pairedHttpRequest) {
          console.warn("No paired request stored, skipping the HTTP response:", {
            tabId,
            fetchRequestId: requestPausedEvent.requestId,
          });
        } else {
          // Do not attempt to get the response body for redirects as it causes an error
          const getResponseBodyResponse = isRedirectResponse(requestPausedEvent)
            ? undefined
            : await getGetResponseBodyResponse(tabId, requestPausedEvent.requestId);
          if (getResponseBodyResponse instanceof Error) {
            console.warn("Failed to get response body:", { error: getResponseBodyResponse });
          } else {
            const httpResponse = newHttpResponse(
              tracingSessionId,
              tabId,
              requestPausedEvent,
              requestPausedEvent.responseStatusCode,
              getResponseBodyResponse,
              pairedHttpRequest,
            );
            await onHttpResponseIntercepted(tabId, httpResponse, pairedHttpRequest);
          }
        }
      }

      // NOTE: Response body cannot be retrieved after calling Fetch.continueResponse
      try {
        await chrome.debugger.sendCommand(source, "Fetch.continueResponse", {
          requestId: requestPausedEvent.requestId,
        });
      } catch (err) {
        console.error("Failed to send Fetch.continueResponse command:", err);
      }
    }
  })().catch((err) => {
    console.error("Unexpected error in Fetch.requestPaused event:", { error: err });
  });
}

async function getGetResponseBodyResponse(
  tabId: number,
  requestId: Protocol.Fetch.RequestId,
): Promise<Protocol.Network.GetResponseBodyResponse | Error> {
  try {
    const getResponseBodyResponse = await chrome.debugger.sendCommand(
      { tabId },
      "Fetch.getResponseBody",
      { requestId },
    );
    return isGetResponseBodyResponse(getResponseBodyResponse)
      ? getResponseBodyResponse
      : new Error("Invalid response body");
  } catch (err) {
    return new Error("Failed to send Fetch.getResponseBody command", { cause: err });
  }
}

function isRedirectResponse(requestPausedEvent: Protocol.Fetch.RequestPausedEvent): boolean {
  return (
    requestPausedEvent.responseStatusCode !== undefined &&
    isRedirectStatusCode(requestPausedEvent.responseStatusCode)
  );
}

function isRequestPausedEvent(u: unknown): u is Protocol.Fetch.RequestPausedEvent {
  // Only validate the properties we use
  return (
    isObject(u) &&
    isRequestId(u.requestId) &&
    isRequest(u.request) &&
    (!("responseStatusCode" in u) || isInteger(u.responseStatusCode))
  );
}

function isGetResponseBodyResponse(u: unknown): u is Protocol.Network.GetResponseBodyResponse {
  return isObject(u) && typeof u.body === "string" && typeof u.base64Encoded === "boolean";
}

function isRequestId(u: unknown): u is Protocol.Fetch.RequestId {
  return typeof u === "string";
}

function isInteger(u: unknown): u is Protocol.integer {
  return typeof u === "number";
}

function isRequest(u: unknown): u is Protocol.Network.Request {
  // Only validate the properties we use
  return (
    isObject(u) &&
    typeof u.url === "string" &&
    typeof u.method === "string" &&
    (!("hasPostData" in u) || typeof u.hasPostData === "boolean") &&
    (!("postDataEntries" in u) || isPostDataEntryArray(u.postDataEntries))
  );
}

function isPostDataEntryArray(u: unknown): u is Protocol.Network.PostDataEntry[] {
  return Array.isArray(u) && u.every(isPostDataEntry);
}

function isPostDataEntry(u: unknown): u is Protocol.Network.PostDataEntry {
  return isObject(u) && (!("bytes" in u) || typeof u.bytes === "string");
}
