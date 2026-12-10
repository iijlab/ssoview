/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import { newHttpArchive, parseHttpArchiveJson, toHttpArchiveJson } from "./http-archive.ts";

function makeRequest(): HttpMessage {
  return {
    id: "msg-1",
    httpTransactionId: "tx-1",
    tracingSessionId: "tracing-session-1",
    observedAt: "2026-01-01T00:00:00Z",
    tabId: 1,
    fetchRequestId: "req-1",
    url: "https://sp.example.com/",
    method: "GET",
    headers: [],
    body: undefined,
    type: "Request",
  } as HttpMessage;
}

describe("newHttpArchive", () => {
  it("wraps the messages with the format version", () => {
    const httpMessages = [makeRequest()];

    expect(newHttpArchive(httpMessages)).toEqual({ version: 2, httpMessages });
  });
});

describe("toHttpArchiveJson", () => {
  it("serializes the archive as JSON", () => {
    const httpArchive = newHttpArchive([makeRequest()]);

    expect(JSON.parse(toHttpArchiveJson(httpArchive))).toEqual(httpArchive);
  });
});

describe("parseHttpArchiveJson", () => {
  it("returns the archive the JSON was made from", () => {
    const httpArchive = newHttpArchive([makeRequest()]);

    expect(parseHttpArchiveJson(toHttpArchiveJson(httpArchive))).toEqual(httpArchive);
  });

  it("returns Error when the JSON is malformed", () => {
    const result = parseHttpArchiveJson("{");

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Failed to parse HTTP archive");
  });

  it("returns Error when the JSON is not an archive", () => {
    const result = parseHttpArchiveJson('{"version":2}');

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Invalid HTTP archive");
  });

  it("returns Error when a message is invalid", () => {
    const result = parseHttpArchiveJson('{"version":2,"httpMessages":[{"id":"msg-1"}]}');

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Invalid HTTP archive");
  });

  it("returns Error for an archive of version 1, which has no transaction IDs", () => {
    const json = JSON.stringify({ version: 1, httpMessages: [] });

    const result = parseHttpArchiveJson(json);

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe("Invalid HTTP archive");
  });

  it("returns Error when a transaction has two requests", () => {
    const json = toHttpArchiveJson(
      newHttpArchive([makeRequest(), { ...makeRequest(), id: "msg-2" }]),
    );

    expect(parseHttpArchiveJson(json)).toBeInstanceOf(Error);
  });

  it("returns the archive when a transaction has a request and a response", () => {
    const httpArchive = newHttpArchive([
      makeRequest(),
      { ...makeRequest(), id: "msg-2", type: "Response", statusCode: 200 } as HttpMessage,
    ]);

    expect(parseHttpArchiveJson(toHttpArchiveJson(httpArchive))).toEqual(httpArchive);
  });

  it("returns Error for an archive without a version", () => {
    expect(parseHttpArchiveJson('{"httpMessages":[]}')).toBeInstanceOf(Error);
  });
});
