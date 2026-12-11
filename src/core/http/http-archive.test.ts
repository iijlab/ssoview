/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { type HttpRequest, type HttpResponse } from "@/core/http/http-message.ts";
import {
  newHttpArchive,
  newHttpTransactions,
  parseHttpArchiveJson,
  toHttpArchiveJson,
} from "./http-archive.ts";

function makeHttpRequest(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    id: "msg-1",
    type: "Request",
    httpTransactionId: "tx-1",
    tracingSessionId: "tracing-session-1",
    observedAt: "2026-01-01T00:00:00.000Z",
    tabId: 1,
    fetchRequestId: "req-1",
    url: "https://sp.example.com/acs?RelayState=abc",
    method: "POST",
    headers: [{ name: "Content-Type", value: "application/x-www-form-urlencoded" }],
    body: "SAMLResponse=PHNhbWxwOlJlc3BvbnNlLz4%3D",
    ...overrides,
  };
}

function makeHttpResponse(overrides: Partial<HttpResponse> = {}): HttpResponse {
  return {
    id: "msg-2",
    type: "Response",
    httpTransactionId: "tx-1",
    tracingSessionId: "tracing-session-1",
    observedAt: "2026-01-01T00:00:00.250Z",
    tabId: 1,
    fetchRequestId: "req-1",
    url: "https://sp.example.com/acs?RelayState=abc",
    method: "POST",
    headers: [
      { name: "Content-Type", value: "text/html" },
      { name: "Location", value: "https://sp.example.com/" },
    ],
    body: "<html>👋</html>",
    statusCode: 302,
    ...overrides,
  };
}

function makeHttpArchiveJson(entry: Record<string, unknown>): string {
  return JSON.stringify({
    log: {
      version: "1.2",
      creator: { name: "WebInspector", version: "537.36" },
      entries: [
        {
          startedDateTime: "2026-01-01T09:00:00.000+09:00",
          time: 100,
          request: { method: "GET", url: "https://idp.example.org/sso", headers: [] },
          response: { status: 200, headers: [], content: { size: 0, mimeType: "" } },
          ...entry,
        },
      ],
    },
  });
}

describe("newHttpArchive", () => {
  it("makes one HAR 1.2 entry from the request and response of a transaction", () => {
    const httpArchive = newHttpArchive([makeHttpRequest(), makeHttpResponse()], "1.2.3");

    expect(httpArchive.log.version).toBe("1.2");
    expect(httpArchive.log.creator).toEqual({ name: "SSOView", version: "1.2.3" });
    expect(httpArchive.log.entries).toEqual([
      {
        startedDateTime: "2026-01-01T00:00:00.000Z",
        time: 250,
        request: {
          method: "POST",
          url: "https://sp.example.com/acs?RelayState=abc",
          httpVersion: "",
          cookies: [],
          headers: [{ name: "Content-Type", value: "application/x-www-form-urlencoded" }],
          queryString: [{ name: "RelayState", value: "abc" }],
          postData: {
            mimeType: "application/x-www-form-urlencoded",
            text: "SAMLResponse=PHNhbWxwOlJlc3BvbnNlLz4%3D",
          },
          headersSize: -1,
          bodySize: -1,
        },
        response: {
          status: 302,
          statusText: "",
          httpVersion: "",
          cookies: [],
          headers: [
            { name: "Content-Type", value: "text/html" },
            { name: "Location", value: "https://sp.example.com/" },
          ],
          content: { size: 17, mimeType: "text/html", text: "<html>👋</html>" },
          redirectURL: "https://sp.example.com/",
          headersSize: -1,
          bodySize: -1,
        },
        cache: {},
        timings: { send: 0, wait: 250, receive: 0 },
      },
    ]);
  });

  it("gives a request without a response an empty response of status 0", () => {
    const httpArchive = newHttpArchive([makeHttpRequest({ method: "GET", body: "" })], "1.2.3");

    const [entry] = httpArchive.log.entries;
    expect(entry!.request.postData).toBeUndefined();
    expect(entry!.time).toBe(0);
    expect(entry!.response).toMatchObject({
      status: 0,
      headers: [],
      content: { size: 0, mimeType: "" },
      redirectURL: "",
    });
  });
});

function toArchivedHttpRequest({ observedAt, url, method, headers, body }: HttpRequest) {
  return { observedAt, url, method, headers, body };
}

describe("parseHttpArchiveJson", () => {
  it("restores the transactions that were exported", () => {
    const httpRequest = makeHttpRequest();
    const httpResponse = makeHttpResponse();
    const otherHttpRequest = makeHttpRequest({ id: "msg-3", httpTransactionId: "tx-2", body: "" });
    const httpArchiveJson = toHttpArchiveJson(
      newHttpArchive([httpRequest, httpResponse, otherHttpRequest], "1.2.3"),
    );

    expect(parseHttpArchiveJson(httpArchiveJson)).toEqual([
      {
        httpRequest: toArchivedHttpRequest(httpRequest),
        httpResponse: {
          observedAt: httpResponse.observedAt,
          headers: httpResponse.headers,
          body: httpResponse.body,
          statusCode: httpResponse.statusCode,
        },
      },
      { httpRequest: toArchivedHttpRequest(otherHttpRequest), httpResponse: undefined },
    ]);
  });

  it("reads a HAR saved by Chrome DevTools", () => {
    const httpArchiveJson = makeHttpArchiveJson({
      startedDateTime: "2026-01-01T09:00:00.000123+09:00",
      time: 100.5,
      request: {
        method: "POST",
        url: "https://sp.example.com/acs",
        httpVersion: "http/2.0",
        headers: [
          { name: "content-type", value: "application/x-www-form-urlencoded" },
          { name: "origin", value: "https://idp.example.org", comment: "" },
        ],
        postData: {
          mimeType: "application/x-www-form-urlencoded",
          text: "SAMLResponse=PHNhbWxwOlJlc3BvbnNlLz4%3D",
          params: [{ name: "SAMLResponse", value: "PHNhbWxwOlJlc3BvbnNlLz4%3D" }],
        },
      },
      response: {
        status: 200,
        headers: [{ name: "content-type", value: "text/html" }],
        content: { size: 7, mimeType: "text/html", text: "PGh0bWwvPg==", encoding: "base64" },
      },
    });

    expect(parseHttpArchiveJson(httpArchiveJson)).toEqual([
      {
        httpRequest: {
          observedAt: "2026-01-01T00:00:00.000Z",
          url: "https://sp.example.com/acs",
          method: "POST",
          headers: [
            { name: "content-type", value: "application/x-www-form-urlencoded" },
            { name: "origin", value: "https://idp.example.org" },
          ],
          body: "SAMLResponse=PHNhbWxwOlJlc3BvbnNlLz4%3D",
        },
        httpResponse: {
          observedAt: "2026-01-01T00:00:00.100Z",
          headers: [{ name: "content-type", value: "text/html" }],
          body: "<html/>",
          statusCode: 200,
        },
      },
    ]);
  });

  it.each([
    ["has no text", undefined],
    ["has an empty text", ""],
  ])("builds the request body from params when postData %s", (_, text) => {
    const httpArchiveJson = makeHttpArchiveJson({
      request: {
        method: "POST",
        url: "https://sp.example.com/acs",
        headers: [],
        postData: {
          mimeType: "application/x-www-form-urlencoded",
          text,
          params: [
            { name: "SAMLResponse", value: "PHNhbWxwOlJlc3BvbnNlLz4=" },
            { name: "RelayState" },
          ],
        },
      },
    });

    const archivedHttpTransactions = parseHttpArchiveJson(httpArchiveJson);

    if (archivedHttpTransactions instanceof Error) throw archivedHttpTransactions;
    expect(archivedHttpTransactions[0]!.httpRequest.body).toBe(
      "SAMLResponse=PHNhbWxwOlJlc3BvbnNlLz4%3D&RelayState=",
    );
  });

  it("reads optional fields written as null as omitted", () => {
    const httpArchiveJson = makeHttpArchiveJson({
      request: { method: "GET", url: "https://idp.example.org/sso", headers: [], postData: null },
      response: { status: 200, headers: [], content: { size: 0, text: null, encoding: null } },
    });

    const archivedHttpTransactions = parseHttpArchiveJson(httpArchiveJson);

    if (archivedHttpTransactions instanceof Error) throw archivedHttpTransactions;
    expect(archivedHttpTransactions[0]!.httpRequest.body).toBe("");
    expect(archivedHttpTransactions[0]!.httpResponse!.body).toBeUndefined();
  });

  it("treats a negative time as no wait", () => {
    const archivedHttpTransactions = parseHttpArchiveJson(makeHttpArchiveJson({ time: -1 }));

    if (archivedHttpTransactions instanceof Error) throw archivedHttpTransactions;
    expect(archivedHttpTransactions[0]!.httpResponse!.observedAt).toBe(
      archivedHttpTransactions[0]!.httpRequest.observedAt,
    );
  });

  it("reads a response of status 0 as no response", () => {
    const httpArchiveJson = makeHttpArchiveJson({
      response: { status: 0, headers: [], content: { size: 0, mimeType: "" } },
    });

    expect(parseHttpArchiveJson(httpArchiveJson)).toEqual([
      { httpRequest: expect.objectContaining({ body: "" }), httpResponse: undefined },
    ]);
  });

  it("returns Error when the JSON is malformed", () => {
    const result = parseHttpArchiveJson("{");

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Failed to parse HTTP archive");
  });

  it.each([
    ["the former SSOView format", { version: 2, httpMessages: [] }],
    ["a log without entries", { log: { version: "1.2" } }],
  ])("returns Error for %s", (_, httpArchive) => {
    const result = parseHttpArchiveJson(JSON.stringify(httpArchive));

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Invalid HTTP archive");
  });

  it.each([
    ["a start time that is not a date", { startedDateTime: "not a date" }],
    [
      "a relative URL",
      { request: { method: "POST", url: "/acs", headers: [], postData: { text: "a=b" } } },
    ],
    ["a time out of the range of dates", { time: 1e300 }],
    [
      "a response body that is not valid base64",
      { response: { status: 200, headers: [], content: { text: "abcde", encoding: "base64" } } },
    ],
  ])("returns Error when an entry has %s", (_, entry) => {
    const result = parseHttpArchiveJson(makeHttpArchiveJson(entry));

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Invalid HTTP archive");
  });

  it("returns Error when one of the entries is malformed", () => {
    const validEntry = JSON.parse(makeHttpArchiveJson({})).log.entries[0];
    const httpArchiveJson = JSON.stringify({
      log: { version: "1.2", entries: [validEntry, { ...validEntry, request: { method: "GET" } }] },
    });

    expect(parseHttpArchiveJson(httpArchiveJson)).toBeInstanceOf(Error);
  });
});

describe("newHttpTransactions", () => {
  it("issues new IDs under the tracing session, with one transaction ID for both sides", () => {
    const httpArchiveJson = toHttpArchiveJson(
      newHttpArchive(
        [
          makeHttpRequest(),
          makeHttpResponse(),
          makeHttpRequest({ id: "msg-3", httpTransactionId: "tx-2" }),
        ],
        "1.2.3",
      ),
    );
    const archivedHttpTransactions = parseHttpArchiveJson(httpArchiveJson);
    if (archivedHttpTransactions instanceof Error) throw archivedHttpTransactions;

    const [first, second] = newHttpTransactions(
      archivedHttpTransactions,
      "tracing-session-imported",
    );

    const messages = [first!.httpRequest, first!.httpResponse!, second!.httpRequest];
    expect(new Set(messages.map((m) => m.id)).size).toBe(3);
    expect(messages.map((m) => m.id)).not.toContain("msg-1");
    expect(messages.every((m) => m.tracingSessionId === "tracing-session-imported")).toBe(true);
    expect(first!.httpResponse!.httpTransactionId).toBe(first!.httpRequest.httpTransactionId);
    expect(second!.httpRequest.httpTransactionId).not.toBe(first!.httpRequest.httpTransactionId);
    expect(first!.httpRequest.httpTransactionId).not.toBe("tx-1");
    expect(first!.httpResponse).toMatchObject({
      url: "https://sp.example.com/acs?RelayState=abc",
      method: "POST",
    });
    expect(second!.httpResponse).toBeUndefined();
  });
});
