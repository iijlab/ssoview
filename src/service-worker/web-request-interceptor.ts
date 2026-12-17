/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import {
  type HttpRequest,
  type HttpResponse,
  isRedirectStatusCode,
} from "@/core/http/http-message.ts";
import {
  newHttpRequestFromWebRequest,
  newHttpResponseFromWebRequest,
  removeUrlFragment,
  type WebRequestBody,
} from "@/core/http/web-request-converter.ts";
import {
  getOngoingTracingSessionId,
  getRecordedTabTracings,
  getTracedTabIds,
} from "@/core/tracing/tracing-state-query.ts";
import {
  cancelAllResponseBodies,
  collectResponseBody,
} from "@/service-worker/response-body-collector.ts";
import { runTracingControl } from "@/service-worker/tracing-control-serializer.ts";

// webRequest records what Fetch does not pause: the requests of a child tab from before
// SSOView attaches to it. Only the main frame is recorded. webRequest cannot read the body of a
// response, so the body comes from Network.

type OnHttpRequestIntercepted = (tabId: number, httpRequest: HttpRequest) => Promise<void>;

type OnHttpResponseIntercepted = (
  tabId: number,
  httpResponse: HttpResponse,
  pairedHttpRequest: HttpRequest,
) => Promise<void>;

// A request that a redirect follows has one hop for each of its URLs, all with the same requestId.
type Hop =
  | {
      type: "waiting";
      tabId: number;
      method: string;
      url: string;
      requestBody: WebRequestBody | undefined;
    }
  | { type: "recording"; httpRequest: Promise<HttpRequest | undefined> };

type RecordingHop = Extract<Hop, { type: "recording" }>;

const requestFilter: chrome.webRequest.RequestFilter = {
  urls: ["http://*/*", "https://*/*"],
  types: ["main_frame"],
};

let handlers:
  | {
      onHttpRequestIntercepted: OnHttpRequestIntercepted;
      onHttpResponseIntercepted: OnHttpResponseIntercepted;
    }
  | undefined;

const hops = new Map<string, Hop>();

let parentTabId: number | undefined;

// webRequest does not pause the request, and the SAML logs are ordered by the ID given when they
// are recorded, so the recording of a tab follows the order in which its events arrived.
const lastRecordingByTab = new Map<number, Promise<unknown>>();

export function registerWebRequestHandlers(
  onRequestIntercepted: OnHttpRequestIntercepted,
  onResponseIntercepted: OnHttpResponseIntercepted,
): void {
  handlers = {
    onHttpRequestIntercepted: onRequestIntercepted,
    onHttpResponseIntercepted: onResponseIntercepted,
  };
}

function getHandlers(): NonNullable<typeof handlers> {
  if (handlers === undefined) {
    throw new Error("The webRequest handlers are not registered");
  }
  return handlers;
}

// The parent tab's requests are left out from the start, not only when they are recorded. The
// tracing starts inside the tracing control, and Chrome holds the Page.enable it sends to the
// parent tab until the tab's navigation ends. If Fetch paused that navigation to wait for a
// recording queued for the tab, the recording would wait for the tracing control, and nothing
// would go on.
export function startWebRequestRecording(tracedParentTabId: number): void {
  parentTabId = tracedParentTabId;
  if (chrome.webRequest.onBeforeRequest.hasListener(onBeforeRequest)) {
    return;
  }

  chrome.webRequest.onBeforeRequest.addListener(onBeforeRequest, requestFilter, ["requestBody"]);
  chrome.webRequest.onSendHeaders.addListener(onSendHeaders, requestFilter, [
    "requestHeaders",
    "extraHeaders",
  ]);
  chrome.webRequest.onBeforeRedirect.addListener(onResponse, requestFilter, [
    "responseHeaders",
    "extraHeaders",
  ]);
  chrome.webRequest.onResponseStarted.addListener(onResponse, requestFilter, [
    "responseHeaders",
    "extraHeaders",
  ]);
  chrome.webRequest.onErrorOccurred.addListener(onErrorOccurred, requestFilter);
}

export function stopWebRequestRecording(): void {
  chrome.webRequest.onBeforeRequest.removeListener(onBeforeRequest);
  chrome.webRequest.onSendHeaders.removeListener(onSendHeaders);
  chrome.webRequest.onBeforeRedirect.removeListener(onResponse);
  chrome.webRequest.onResponseStarted.removeListener(onResponse);
  chrome.webRequest.onErrorOccurred.removeListener(onErrorOccurred);
  hops.clear();
  // A child tab with a recording still queued can become the parent tab of the next tracing, whose
  // start must not wait for it.
  lastRecordingByTab.clear();
  cancelAllResponseBodies();
}

// For a request that Fetch pauses, Chrome delivers onBeforeRequest, then Fetch.requestPaused, then
// onSendHeaders with extraHeaders, always in this order. So a hop that is still here when
// onSendHeaders arrives was not paused, and webRequest records it. Of the hops that match, the last
// one is the paused one, because its onBeforeRequest came just before.
export function cedeRequestToFetch(tabId: number, method: string, url: string): void {
  const requestUrl = removeUrlFragment(url);
  for (const [requestId, hop] of [...hops].reverse()) {
    if (
      hop.type === "waiting" &&
      hop.tabId === tabId &&
      hop.method === method &&
      hop.url === requestUrl
    ) {
      hops.delete(requestId);
      return;
    }
  }
}

// The recording that is queued for the tab now, or undefined when none is. Fetch waits for it
// before recording a message, so that the messages are recorded in the order they arrived.
export function getWebRequestRecording(tabId: number): Promise<unknown> | undefined {
  return lastRecordingByTab.get(tabId);
}

// The listener returns undefined as the type of the event wants, because it can also block.
function onBeforeRequest(details: chrome.webRequest.OnBeforeRequestDetails): undefined {
  if (
    details.tabId < 0 ||
    details.tabId === parentTabId ||
    details.documentLifecycle === "prerender"
  ) {
    return undefined;
  }

  // Delete first, so that the new hop is the last one when Fetch looks for the one it paused.
  hops.delete(details.requestId);
  hops.set(details.requestId, {
    type: "waiting",
    tabId: details.tabId,
    method: details.method,
    url: removeUrlFragment(details.url),
    requestBody: details.requestBody,
  });
  return undefined;
}

function onSendHeaders(details: chrome.webRequest.OnSendHeadersDetails): void {
  decide(details.requestId, details.requestHeaders ?? []);
}

function onResponse(
  details: chrome.webRequest.OnBeforeRedirectDetails | chrome.webRequest.OnResponseStartedDetails,
): void {
  const observedAt = new Date().toISOString();
  const hop = decide(details.requestId, undefined, observedAt);
  hops.delete(details.requestId);
  if (hop === undefined) {
    return;
  }

  const { tabId, statusCode, url } = details;
  const responseHeaders = details.responseHeaders ?? [];
  // Starts here, not when the recording has its turn, so that no event for the body is missed.
  const responseBody = isRedirectStatusCode(statusCode)
    ? undefined
    : collectResponseBody(tabId, url);
  enqueueRecording(tabId, async () => {
    const httpRequest = await hop.httpRequest;
    if (httpRequest === undefined) {
      return;
    }
    // Outside the tracing control, which must go on while the page loads.
    const body = await responseBody;
    await runTracingControl(async () => {
      const tracingSessionId = await getTracingSessionIdOfChildTab(tabId);
      if (tracingSessionId !== httpRequest.tracingSessionId) {
        return;
      }
      await getHandlers().onHttpResponseIntercepted(
        tabId,
        newHttpResponseFromWebRequest(
          tracingSessionId,
          tabId,
          observedAt,
          { statusCode, responseHeaders, body },
          httpRequest,
        ),
        httpRequest,
      );
    });
  });
}

function onErrorOccurred(details: chrome.webRequest.OnErrorOccurredDetails): void {
  // A request that was already recorded stays, as it does when Fetch records it.
  hops.delete(details.requestId);
}

// Decides how the hop is recorded when its request headers arrive, or when its response arrives
// first. A hop is decided once. A second onSendHeaders, after an authentication, changes nothing.
function decide(
  requestId: string,
  requestHeaders: chrome.webRequest.HttpHeader[] | undefined,
  observedAt = new Date().toISOString(),
): RecordingHop | undefined {
  const hop = hops.get(requestId);
  if (hop === undefined) {
    return undefined;
  } else if (hop.type === "recording") {
    return hop;
  }

  const recordingHop: RecordingHop = {
    type: "recording",
    httpRequest: enqueueRecording(hop.tabId, () => recordRequest(hop, requestHeaders, observedAt)),
  };
  hops.set(requestId, recordingHop);
  return recordingHop;
}

function recordRequest(
  hop: Extract<Hop, { type: "waiting" }>,
  requestHeaders: chrome.webRequest.HttpHeader[] | undefined,
  observedAt: string,
): Promise<HttpRequest | undefined> {
  return runTracingControl(async () => {
    const tracingSessionId = await getTracingSessionIdOfChildTab(hop.tabId);
    if (tracingSessionId === undefined) {
      return undefined;
    }

    const httpRequest = newHttpRequestFromWebRequest(
      tracingSessionId,
      hop.tabId,
      observedAt,
      hop,
      requestHeaders,
    );
    await getHandlers().onHttpRequestIntercepted(hop.tabId, httpRequest);
    return httpRequest;
  });
}

// The session that is tracing the tab as a child tab now, or undefined when none is. webRequest also
// reports the tabs that SSOView does not trace: a tab that the parent tab opened before the tracing
// began, and a child tab whose tracing ended. The debugging state is checked as well, because the
// stop of a child tab may be missing from the records.
// tabs.onCreated always arrives before the webRequest events of the tab, so by the time the
// tracing control gets to this, a child tab has its tab tracing recorded.
async function getTracingSessionIdOfChildTab(tabId: number): Promise<string | undefined> {
  const recordedTabTracings = await getRecordedTabTracings();
  if (recordedTabTracings instanceof Error) {
    console.warn("Failed to get the recorded tab tracings:", recordedTabTracings);
    return undefined;
  } else if (!recordedTabTracings.some((t) => t.tabId === tabId && t.openerTabId !== undefined)) {
    return undefined;
  }

  const tracedTabIds = await getTracedTabIds();
  if (tracedTabIds instanceof Error) {
    console.warn("Failed to get the traced tabs:", tracedTabIds);
    return undefined;
  } else if (!tracedTabIds.includes(tabId)) {
    return undefined;
  }

  const tracingSessionId = await getOngoingTracingSessionId();
  if (tracingSessionId instanceof Error) {
    console.warn("Failed to get ongoing tracing session:", tracingSessionId);
    return undefined;
  }
  return tracingSessionId;
}

// A recording waits for the tracing control, so nothing that runs in the tracing control may wait
// for a recording, not even through a navigation that Fetch paused.
function enqueueRecording<T>(tabId: number, task: () => Promise<T>): Promise<T | undefined> {
  const lastRecording = lastRecordingByTab.get(tabId) ?? Promise.resolve();
  const recording = lastRecording.then(task).catch((err) => {
    console.error("Unexpected error in webRequest recording:", { error: err });
    return undefined;
  });
  lastRecordingByTab.set(tabId, recording);
  void recording.then(() => {
    if (lastRecordingByTab.get(tabId) === recording) {
      lastRecordingByTab.delete(tabId);
    }
  });
  return recording;
}
