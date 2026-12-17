/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { v7 as uuidv7 } from "uuid";
import { type HttpRequest, type HttpResponse } from "@/core/http/http-message.ts";

export type WebRequestBody = NonNullable<chrome.webRequest.OnBeforeRequestDetails["requestBody"]>;

// Like Fetch, the recorded URL has no fragment.
export function removeUrlFragment(url: string): string {
  const fragmentIndex = url.indexOf("#");
  return fragmentIndex === -1 ? url : url.slice(0, fragmentIndex);
}

export function newHttpRequestFromWebRequest(
  tracingSessionId: string,
  tabId: number,
  observedAt: string,
  details: { method: string; url: string; requestBody: WebRequestBody | undefined },
  // undefined when the response arrived before the headers were known.
  requestHeaders: chrome.webRequest.HttpHeader[] | undefined,
): HttpRequest {
  const headers = requestHeaders && toHeaderEntries(requestHeaders);
  return {
    id: uuidv7(),
    observedAt,
    type: "Request",
    httpTransactionId: uuidv7(),
    tracingSessionId,
    tabId,
    capturedBy: "WebRequest",
    url: details.url,
    method: details.method,
    headers: headers ?? [],
    body: toRequestBody(details.requestBody, headers),
  };
}

// webRequest cannot read the body of a response.
export function newHttpResponseFromWebRequest(
  tracingSessionId: string,
  tabId: number,
  observedAt: string,
  details: { statusCode: number; responseHeaders: chrome.webRequest.HttpHeader[] },
  httpRequest: HttpRequest,
): HttpResponse {
  return {
    id: uuidv7(),
    observedAt,
    type: "Response",
    httpTransactionId: httpRequest.httpTransactionId,
    tracingSessionId,
    tabId,
    capturedBy: "WebRequest",
    url: httpRequest.url,
    method: httpRequest.method,
    headers: toHeaderEntries(details.responseHeaders),
    body: undefined,
    statusCode: details.statusCode,
  };
}

export function toHeaderEntries(
  headers: chrome.webRequest.HttpHeader[],
): Protocol.Fetch.HeaderEntry[] {
  return headers.map(({ name, value, binaryValue }) => ({
    name,
    // A value that is not UTF-8 comes as bytes. Each byte stands for one character.
    value: value ?? (binaryValue ?? []).map((byte) => String.fromCharCode(byte)).join(""),
  }));
}

// webRequest gives the body parsed (formData) or in pieces (raw), not as the bytes that were
// sent. No body is "", and a body that cannot be given as text is undefined.
export function toRequestBody(
  requestBody: WebRequestBody | undefined,
  requestHeaders: Protocol.Fetch.HeaderEntry[] | undefined,
): string | undefined {
  if (requestBody === undefined) {
    return "";
  } else if (
    requestBody.error !== undefined ||
    // formData looks the same for a multipart form, so the headers have to tell.
    requestHeaders === undefined ||
    isMultipart(requestHeaders)
  ) {
    return undefined;
  } else if (requestBody.formData !== undefined) {
    return formDataToUrlEncoded(requestBody.formData);
  } else if (requestBody.raw !== undefined) {
    return rawToText(requestBody.raw);
  }
  return "";
}

function isMultipart(requestHeaders: Protocol.Fetch.HeaderEntry[]): boolean {
  const contentType = requestHeaders.find((h) => h.name.toLowerCase() === "content-type")?.value;
  return contentType !== undefined && /^\s*multipart\//i.test(contentType);
}

function formDataToUrlEncoded(formData: NonNullable<WebRequestBody["formData"]>): string {
  return Object.entries(formData)
    .flatMap(([name, values]) =>
      values.map((value) => `${toUrlEncoded(name)}=${toUrlEncoded(value)}`),
    )
    .join("&");
}

// URLSearchParams takes only strings, and a value that is not UTF-8 comes as bytes.
function toUrlEncoded(value: string | ArrayBuffer): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
  return Array.from(bytes, (byte) => {
    const character = String.fromCharCode(byte);
    if (/[A-Za-z0-9*\-._]/.test(character)) {
      return character;
    }
    return character === " " ? "+" : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
}

function rawToText(raw: NonNullable<WebRequestBody["raw"]>): string | undefined {
  if (raw.some((element) => element.file !== undefined)) {
    return undefined;
  }

  // One decoder for all the pieces, because a character can be split across two of them.
  const decoder = new TextDecoder();
  return (
    raw
      .map(({ bytes }) => (bytes === undefined ? "" : decoder.decode(bytes, { stream: true })))
      .join("") + decoder.decode()
  );
}
