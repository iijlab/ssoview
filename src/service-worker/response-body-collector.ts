/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { Base64 } from "js-base64";
import { decodeResponseBody, isGetResponseBodyResponse } from "@/core/http/http-message.ts";
import { removeUrlFragment } from "@/core/http/web-request-converter.ts";
import { isObject } from "@/shared/type-guard.ts";

// Chrome holds the answers to the commands sent here during a navigation. While Fetch pauses the
// next navigation to wait for the body, they do not come, so the wait ends soon after the pause.

const networkResponseTimeoutMs = 1000;
const releaseTimeoutMs = 100;
// Once the stream has started, the rest of the page comes even while Fetch pauses the navigation.
const startedStreamReleaseTimeoutMs = 1000;

type BodyCollection = {
  tabId: number;
  url: string;
  networkRequestId: string | undefined;
  streamStarted: boolean;
  chunks: Uint8Array[];
  loaded: boolean;
  wholeBodyRequested: boolean;
  resolve: (body: string | undefined) => void;
};

const bodyCollections = new Map<number, BodyCollection>();

export function registerResponseBodyHandlers(): void {
  chrome.debugger.onEvent.addListener((source, method, params) => {
    if (source.tabId === undefined) {
      return;
    } else if (method === "Network.responseReceived" && isResponseReceivedEvent(params)) {
      onResponseReceived(source.tabId, params);
      return;
    } else if (!isLoadingEvent(params)) {
      return;
    }

    const bodyCollection = bodyCollections.get(source.tabId);
    if (bodyCollection === undefined || bodyCollection.networkRequestId !== params.requestId) {
      return;
    } else if (method === "Network.dataReceived" && typeof params.data === "string") {
      bodyCollection.chunks.push(Base64.toUint8Array(params.data));
    } else if (method === "Network.loadingFinished") {
      onLoadingFinished(bodyCollection, params.requestId);
    } else if (method === "Network.loadingFailed") {
      finish(bodyCollection, undefined);
    }
  });
}

// Call it as soon as webRequest reports the response, which is before Network does.
export function collectResponseBody(tabId: number, url: string): Promise<string | undefined> {
  cancelResponseBody(tabId);

  const { promise, resolve } = Promise.withResolvers<string | undefined>();
  const bodyCollection: BodyCollection = {
    tabId,
    url: removeUrlFragment(url),
    networkRequestId: undefined,
    streamStarted: false,
    chunks: [],
    loaded: false,
    wholeBodyRequested: false,
    resolve,
  };
  bodyCollections.set(tabId, bodyCollection);
  setTimeout(() => {
    if (bodyCollection.networkRequestId === undefined) {
      finish(bodyCollection, undefined);
    }
  }, networkResponseTimeoutMs);
  return promise;
}

export function giveUpResponseBodySoon(tabId: number): void {
  const bodyCollection = bodyCollections.get(tabId);
  if (bodyCollection === undefined) {
    return;
  }

  setTimeout(() => {
    if (!bodyCollection.streamStarted) {
      finish(bodyCollection, undefined);
    }
  }, releaseTimeoutMs);
  setTimeout(() => finish(bodyCollection, undefined), startedStreamReleaseTimeoutMs);
}

export function cancelResponseBody(tabId: number): void {
  bodyCollections.get(tabId)?.resolve(undefined);
  bodyCollections.delete(tabId);
}

export function cancelAllResponseBodies(): void {
  for (const tabId of [...bodyCollections.keys()]) {
    cancelResponseBody(tabId);
  }
}

function onResponseReceived(
  tabId: number,
  { requestId, loaderId, type, response }: Protocol.Network.ResponseReceivedEvent,
): void {
  if (type !== "Document" || requestId !== loaderId) {
    return;
  }

  const bodyCollection = bodyCollections.get(tabId);
  if (bodyCollection === undefined) {
    // webRequest reports a response before Network does, so this page needs no body from Network,
    // and Fetch records the ones after it.
    disableNetwork(tabId);
  } else if (
    bodyCollection.networkRequestId === undefined &&
    bodyCollection.url === removeUrlFragment(response.url)
  ) {
    bodyCollection.networkRequestId = requestId;
    void startStream(bodyCollection, requestId);
  }
}

async function startStream(bodyCollection: BodyCollection, requestId: string): Promise<void> {
  try {
    const streamResourceContentResponse = await chrome.debugger.sendCommand(
      { tabId: bodyCollection.tabId },
      "Network.streamResourceContent",
      { requestId },
    );
    if (!isStreamResourceContentResponse(streamResourceContentResponse)) {
      throw new Error("Invalid streamed content");
    }
    bodyCollection.chunks.unshift(Base64.toUint8Array(streamResourceContentResponse.bufferedData));
    bodyCollection.streamStarted = true;
  } catch {
    // When the stream fails because Network does not know the page, loadingFinished may never come.
    await requestWholeBody(bodyCollection, requestId);
    return;
  }

  if (bodyCollection.loaded) {
    finish(bodyCollection, decodeChunks(bodyCollection.chunks));
  }
}

function onLoadingFinished(bodyCollection: BodyCollection, requestId: string): void {
  bodyCollection.loaded = true;
  if (bodyCollection.streamStarted) {
    finish(bodyCollection, decodeChunks(bodyCollection.chunks));
  } else {
    // Waiting for the stream to fail first would let the next navigation start in between.
    void requestWholeBody(bodyCollection, requestId);
  }
}

async function requestWholeBody(bodyCollection: BodyCollection, requestId: string): Promise<void> {
  if (bodyCollection.wholeBodyRequested) {
    return;
  }

  bodyCollection.wholeBodyRequested = true;
  let body: string | undefined;
  try {
    const getResponseBodyResponse = await chrome.debugger.sendCommand(
      { tabId: bodyCollection.tabId },
      "Network.getResponseBody",
      { requestId },
    );
    if (isGetResponseBodyResponse(getResponseBodyResponse)) {
      body = decodeResponseBody(getResponseBodyResponse);
    }
  } catch (err) {
    console.debug("The response body is not available:", {
      tabId: bodyCollection.tabId,
      error: err,
    });
  }
  finish(bodyCollection, body);
}

function finish(bodyCollection: BodyCollection, body: string | undefined): void {
  const { tabId, resolve } = bodyCollection;
  if (bodyCollections.get(tabId) !== bodyCollection) {
    return;
  }

  bodyCollections.delete(tabId);
  resolve(body);
  disableNetwork(tabId);
}

// Without this, Network would report every request of the tab until the tracing ends.
function disableNetwork(tabId: number): void {
  chrome.debugger.sendCommand({ tabId }, "Network.disable").catch(() => {});
}

function decodeChunks(chunks: Uint8Array[]): string {
  const decoder = new TextDecoder();
  return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join("") + decoder.decode();
}

function isResponseReceivedEvent(u: unknown): u is Protocol.Network.ResponseReceivedEvent {
  return (
    isObject(u) &&
    typeof u.requestId === "string" &&
    typeof u.loaderId === "string" &&
    typeof u.type === "string" &&
    isObject(u.response) &&
    typeof u.response.url === "string"
  );
}

function isLoadingEvent(u: unknown): u is { requestId: string; data?: unknown } {
  return isObject(u) && typeof u.requestId === "string";
}

function isStreamResourceContentResponse(
  u: unknown,
): u is Protocol.Network.StreamResourceContentResponse {
  return isObject(u) && typeof u.bufferedData === "string";
}
