/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { Base64 } from "js-base64";
import { describe, expect, it } from "vitest";
import {
  type HttpRequest,
  getHeaderValue,
  isHttpMessage,
  isRedirectStatusCode,
  newHttpRequest,
  newHttpResponse,
} from "./http-message.ts";

function makeRequest(overrides: Record<string, unknown> = {}): HttpRequest {
  return {
    id: "msg-1",
    httpTransactionId: "tx-1",
    observedAt: "2026-01-01T00:00:00Z",
    type: "Request",
    tracingSessionId: "tracing-session-1",
    tabId: 1,
    fetchRequestId: "req-1",
    url: "https://example.com/",
    method: "GET",
    headers: [],
    body: "",
    ...overrides,
  } as unknown as HttpRequest;
}

function makeRequestPausedEvent(
  request: Record<string, unknown> = {},
  overrides: Record<string, unknown> = {},
): Protocol.Fetch.RequestPausedEvent {
  return {
    requestId: "req-1",
    request: {
      url: "https://example.com/",
      method: "GET",
      headers: { Host: "example.com" },
      ...request,
    },
    ...overrides,
  } as unknown as Protocol.Fetch.RequestPausedEvent;
}

describe("isHttpMessage", () => {
  const validHttpRequest = {
    id: "msg-123",
    httpTransactionId: "tx-123",
    observedAt: "2026-01-01T00:00:00Z",
    tracingSessionId: "tracing-session-1",
    tabId: 1,
    fetchRequestId: "req-123",
    headers: [{ name: "Content-Type", value: "text/html" }],
    url: "https://example.com/",
    method: "GET",
    type: "Request",
    body: "",
  };

  const validHttpResponse = {
    id: "msg-124",
    httpTransactionId: "tx-123",
    observedAt: "2026-01-01T00:00:00Z",
    tracingSessionId: "tracing-session-1",
    tabId: 1,
    fetchRequestId: "req-123",
    headers: [{ name: "Content-Type", value: "text/html" }],
    url: "https://example.com/",
    method: "GET",
    type: "Response",
    statusCode: 200,
    body: "<html></html>",
  };

  it("returns true for valid HttpRequest", () => {
    expect(isHttpMessage(validHttpRequest)).toBe(true);
  });

  it("returns true for valid HttpResponse", () => {
    expect(isHttpMessage(validHttpResponse)).toBe(true);
  });

  it("returns false for null", () => {
    expect(isHttpMessage(null)).toBe(false);
  });

  it("returns false for undefined", () => {
    expect(isHttpMessage(undefined)).toBe(false);
  });

  it("returns false when id is missing", () => {
    const { id, ...msg } = validHttpRequest;
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns false when observedAt is missing", () => {
    const { observedAt, ...msg } = validHttpRequest;
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns false when tracingSessionId is missing", () => {
    const { tracingSessionId, ...msg } = validHttpRequest;
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns true when tabId and fetchRequestId are missing", () => {
    const { tabId, fetchRequestId, ...msg } = validHttpRequest;
    expect(isHttpMessage(msg)).toBe(true);
  });

  it.each(["Fetch", "WebRequest"])("returns true when capturedBy is %s", (capturedBy) => {
    expect(isHttpMessage({ ...validHttpRequest, capturedBy })).toBe(true);
    expect(isHttpMessage({ ...validHttpResponse, capturedBy })).toBe(true);
  });

  it("returns true when capturedBy is missing", () => {
    expect(isHttpMessage(validHttpRequest)).toBe(true);
    expect(isHttpMessage(validHttpResponse)).toBe(true);
  });

  it("returns false when capturedBy is not a known mechanism", () => {
    expect(isHttpMessage({ ...validHttpRequest, capturedBy: "Network" })).toBe(false);
    expect(isHttpMessage({ ...validHttpResponse, capturedBy: 1 })).toBe(false);
  });

  it("returns false when tabId is not a number", () => {
    const msg = { ...validHttpRequest, tabId: "1" };
    expect(isHttpMessage(msg)).toBe(false);
  });

  // JSON round-trips drop a body that is undefined.
  it("returns true when body is missing", () => {
    const { body, ...msg } = validHttpRequest;
    expect(isHttpMessage(msg)).toBe(true);
  });

  it("returns false when body is not a string", () => {
    const msg = { ...validHttpRequest, body: 123 };
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns false when type is invalid", () => {
    const msg = { ...validHttpRequest, type: "Invalid" };
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns false when headers is not an array", () => {
    const msg = { ...validHttpRequest, headers: "invalid" };
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns false when headers contains invalid entry", () => {
    const msg = { ...validHttpRequest, headers: [{ name: "Content-Type" }] };
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns false for Response without statusCode", () => {
    const { statusCode, ...msg } = validHttpResponse;
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns false for Request without httpTransactionId", () => {
    const { httpTransactionId, ...msg } = validHttpRequest;
    expect(isHttpMessage(msg)).toBe(false);
  });

  it("returns false for Response without httpTransactionId", () => {
    const { httpTransactionId, ...msg } = validHttpResponse;
    expect(isHttpMessage(msg)).toBe(false);
  });
});

describe("isRedirectStatusCode", () => {
  it.each([
    [299, false],
    [300, true],
    [302, true],
    [399, true],
    [400, false],
  ])("returns the result for %i", (statusCode, expected) => {
    expect(isRedirectStatusCode(statusCode)).toBe(expected);
  });
});

describe("getHeaderValue", () => {
  const httpMessage = makeRequest({
    headers: [
      { name: "Content-Type", value: "text/html" },
      { name: "X-Custom-Header", value: "custom-value" },
      { name: "Cache-Control", value: "no-cache" },
    ],
  });

  it("returns header value for exact case match", () => {
    expect(getHeaderValue(httpMessage, "Content-Type")).toBe("text/html");
  });

  it("returns header value for case-insensitive match", () => {
    expect(getHeaderValue(httpMessage, "content-type")).toBe("text/html");
    expect(getHeaderValue(httpMessage, "CONTENT-TYPE")).toBe("text/html");
  });

  it("returns undefined for non-existent header", () => {
    expect(getHeaderValue(httpMessage, "X-Not-Found")).toBeUndefined();
  });

  it("returns value for custom header", () => {
    expect(getHeaderValue(httpMessage, "x-custom-header")).toBe("custom-value");
  });
});

describe("newHttpRequest", () => {
  it("carries over the request attributes", () => {
    const requestPausedEvent = makeRequestPausedEvent({
      url: "https://sp.example.com/SAML2/ACS",
      method: "POST",
    });

    const httpRequest = newHttpRequest("tracing-session-1", 1, requestPausedEvent);

    expect(httpRequest).toMatchObject({
      type: "Request",
      fetchRequestId: "req-1",
      url: "https://sp.example.com/SAML2/ACS",
      method: "POST",
    });
  });

  it("records that Fetch captured it", () => {
    expect(newHttpRequest("tracing-session-1", 1, makeRequestPausedEvent())).toMatchObject({
      capturedBy: "Fetch",
    });
  });

  it("belongs to the given tracing session and tab", () => {
    const httpRequest = newHttpRequest("tracing-session-1", 1, makeRequestPausedEvent());

    expect(httpRequest).toMatchObject({ tracingSessionId: "tracing-session-1", tabId: 1 });
  });

  it("assigns a unique ID", () => {
    const requestPausedEvent = makeRequestPausedEvent();

    const first = newHttpRequest("tracing-session-1", 1, requestPausedEvent);
    const second = newHttpRequest("tracing-session-1", 1, requestPausedEvent);

    expect(first.id).not.toBe("");
    expect(first.id).not.toBe(second.id);
  });

  it("assigns a unique transaction ID", () => {
    const requestPausedEvent = makeRequestPausedEvent();

    const first = newHttpRequest("tracing-session-1", 1, requestPausedEvent);
    const second = newHttpRequest("tracing-session-1", 1, requestPausedEvent);

    expect(first.httpTransactionId).not.toBe("");
    expect(first.httpTransactionId).not.toBe(second.httpTransactionId);
  });

  it("converts headers from an object to entries", () => {
    const requestPausedEvent = makeRequestPausedEvent({
      headers: { Host: "example.com", "Content-Type": "text/html" },
    });

    const httpRequest = newHttpRequest("tracing-session-1", 1, requestPausedEvent);

    expect(httpRequest.headers).toEqual([
      { name: "Host", value: "example.com" },
      { name: "Content-Type", value: "text/html" },
    ]);
  });

  it("returns an empty body when the request has no post data", () => {
    const httpRequest = newHttpRequest("tracing-session-1", 1, makeRequestPausedEvent());

    expect(httpRequest.body).toBe("");
  });

  it("returns an empty body when postDataEntries is missing", () => {
    const httpRequest = newHttpRequest(
      "tracing-session-1",
      1,
      makeRequestPausedEvent({ hasPostData: true }),
    );

    expect(httpRequest.body).toBe("");
  });

  it("decodes and concatenates postDataEntries", () => {
    const requestPausedEvent = makeRequestPausedEvent({
      hasPostData: true,
      postDataEntries: [
        { bytes: Base64.encode("SAMLResponse=abc") },
        { bytes: Base64.encode("&RelayState=xyz") },
      ],
    });

    const httpRequest = newHttpRequest("tracing-session-1", 1, requestPausedEvent);

    expect(httpRequest.body).toBe("SAMLResponse=abc&RelayState=xyz");
  });

  it("skips postDataEntries without bytes", () => {
    const requestPausedEvent = makeRequestPausedEvent({
      hasPostData: true,
      postDataEntries: [{ bytes: Base64.encode("a") }, {}, { bytes: Base64.encode("b") }],
    });

    const httpRequest = newHttpRequest("tracing-session-1", 1, requestPausedEvent);

    expect(httpRequest.body).toBe("ab");
  });
});

describe("newHttpResponse", () => {
  it("carries over the response attributes", () => {
    const requestPausedEvent = makeRequestPausedEvent(
      {},
      {
        responseStatusCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "text/html" }],
      },
    );

    const httpResponse = newHttpResponse(
      "tracing-session-1",
      1,
      requestPausedEvent,
      200,
      { body: "<html></html>", base64Encoded: false },
      makeRequest(),
    );

    expect(httpResponse).toMatchObject({
      type: "Response",
      fetchRequestId: "req-1",
      statusCode: 200,
      headers: [{ name: "Content-Type", value: "text/html" }],
      body: "<html></html>",
    });
  });

  it("records that Fetch captured it", () => {
    const httpResponse = newHttpResponse(
      "tracing-session-1",
      1,
      makeRequestPausedEvent({}, { responseStatusCode: 200 }),
      200,
      undefined,
      makeRequest(),
    );

    expect(httpResponse).toMatchObject({ capturedBy: "Fetch" });
  });

  it("belongs to the given tracing session and tab", () => {
    const httpResponse = newHttpResponse(
      "tracing-session-1",
      1,
      makeRequestPausedEvent({}, { responseStatusCode: 200 }),
      200,
      { body: "", base64Encoded: false },
      makeRequest(),
    );

    expect(httpResponse).toMatchObject({ tracingSessionId: "tracing-session-1", tabId: 1 });
  });

  it("returns empty headers when responseHeaders is missing", () => {
    const httpResponse = newHttpResponse(
      "tracing-session-1",
      1,
      makeRequestPausedEvent({}, { responseStatusCode: 200 }),
      200,
      { body: "", base64Encoded: false },
      makeRequest(),
    );

    expect(httpResponse).toMatchObject({ headers: [] });
  });

  it("decodes a base64 encoded response body", () => {
    const httpResponse = newHttpResponse(
      "tracing-session-1",
      1,
      makeRequestPausedEvent({}, { responseStatusCode: 200 }),
      200,
      { body: Base64.encode("<html></html>"), base64Encoded: true },
      makeRequest(),
    );

    expect(httpResponse).toMatchObject({ body: "<html></html>" });
  });

  it("assigns an ID distinct from the paired request", () => {
    const httpRequest = makeRequest();

    const httpResponse = newHttpResponse(
      "tracing-session-1",
      1,
      makeRequestPausedEvent({}, { responseStatusCode: 200 }),
      200,
      { body: "", base64Encoded: false },
      httpRequest,
    );

    expect(httpResponse.id).not.toBe("");
    expect(httpResponse.id).not.toBe(httpRequest.id);
  });

  it("copies the transaction ID of the given paired request", () => {
    const httpRequest = makeRequest({ httpTransactionId: "tx-9" });

    const httpResponse = newHttpResponse(
      "tracing-session-1",
      1,
      makeRequestPausedEvent({}, { responseStatusCode: 200 }),
      200,
      { body: "", base64Encoded: false },
      httpRequest,
    );

    expect(httpResponse.httpTransactionId).toBe("tx-9");
  });

  it("leaves the body undefined when the response body is not given", () => {
    const httpResponse = newHttpResponse(
      "tracing-session-1",
      1,
      makeRequestPausedEvent({}, { responseStatusCode: 302 }),
      302,
      undefined,
      makeRequest(),
    );

    expect(httpResponse.statusCode).toBe(302);
    expect(httpResponse.body).toBeUndefined();
  });
});
