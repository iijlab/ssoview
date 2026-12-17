/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { type HttpRequest } from "@/core/http/http-message.ts";
import {
  newHttpRequestFromWebRequest,
  newHttpResponseFromWebRequest,
  removeUrlFragment,
  toHeaderEntries,
  toRequestBody,
  type WebRequestBody,
} from "./web-request-converter.ts";

const utf8 = (text: string) => new TextEncoder().encode(text).buffer;

const formHeaders = [{ name: "Content-Type", value: "application/x-www-form-urlencoded" }];

describe("removeUrlFragment", () => {
  it.each([
    ["https://sp.example.com/a?b=c#frag", "https://sp.example.com/a?b=c"],
    ["https://sp.example.com/a#", "https://sp.example.com/a"],
    ["https://sp.example.com/a?b=c", "https://sp.example.com/a?b=c"],
  ])("turns %s into %s", (url, expected) => {
    expect(removeUrlFragment(url)).toBe(expected);
  });
});

describe("toHeaderEntries", () => {
  it("keeps the order and the values", () => {
    expect(
      toHeaderEntries([
        { name: "Host", value: "sp.example.com" },
        { name: "Accept", value: "text/html" },
      ]),
    ).toEqual([
      { name: "Host", value: "sp.example.com" },
      { name: "Accept", value: "text/html" },
    ]);
  });

  it("decodes a value that came as bytes, one character for each byte", () => {
    expect(toHeaderEntries([{ name: "X-Binary", binaryValue: [0x61, 0xe9, 0xff] }])).toEqual([
      { name: "X-Binary", value: "aéÿ" },
    ]);
  });

  it("gives an empty value when a header has neither", () => {
    expect(toHeaderEntries([{ name: "X-Empty" }])).toEqual([{ name: "X-Empty", value: "" }]);
  });
});

describe("toRequestBody", () => {
  it("is empty when the request has no body", () => {
    expect(toRequestBody(undefined, [])).toBe("");
    expect(toRequestBody({}, [])).toBe("");
  });

  it("is undefined when webRequest could not read the body", () => {
    expect(toRequestBody({ error: "Unknown error." }, formHeaders)).toBeUndefined();
  });

  it("builds a URL-encoded string from the form data, in the order of the keys and values", () => {
    const requestBody: WebRequestBody = {
      formData: { SAMLResponse: ["PHNhbWw+AA=="], RelayState: ["a b", "c&d"] },
    };

    expect(toRequestBody(requestBody, formHeaders)).toBe(
      "SAMLResponse=PHNhbWw%2BAA%3D%3D&RelayState=a+b&RelayState=c%26d",
    );
  });

  it("encodes every character as URLSearchParams does", () => {
    const text = Array.from({ length: 0x180 }, (_, i) => String.fromCharCode(i)).join("") + "€😀";

    expect(toRequestBody({ formData: { [text]: [text] } }, formHeaders)).toBe(
      new URLSearchParams([[text, text]]).toString(),
    );
  });

  it("keeps the bytes of a form value that is not UTF-8", () => {
    const shiftJis = new Uint8Array([0x82, 0xa0, 0x20, 0x61]).buffer;

    expect(toRequestBody({ formData: { name: [shiftJis] } }, formHeaders)).toBe("name=%82%A0+a");
  });

  it("is undefined when the headers are unknown, as the form may be multipart", () => {
    expect(toRequestBody({ formData: { name: ["value"] } }, undefined)).toBeUndefined();
    expect(toRequestBody(undefined, undefined)).toBe("");
  });

  it("is undefined for a multipart form, whose boundaries are not given", () => {
    const requestBody: WebRequestBody = { formData: { name: ["value"] } };
    const headers = [{ name: "content-type", value: "multipart/form-data; boundary=x" }];

    expect(toRequestBody(requestBody, headers)).toBeUndefined();
  });

  it("is undefined for a multipart body that came in pieces", () => {
    const requestBody: WebRequestBody = { raw: [{ bytes: utf8("--x") }] };
    const headers = [{ name: "Content-Type", value: "Multipart/Related" }];

    expect(toRequestBody(requestBody, headers)).toBeUndefined();
  });

  it("concatenates the pieces and decodes them as UTF-8, even when a character is split", () => {
    const bytes = new TextEncoder().encode("😀😁");
    const requestBody: WebRequestBody = {
      raw: [{ bytes: bytes.slice(0, 2).buffer }, { bytes: bytes.slice(2).buffer }],
    };

    expect(toRequestBody(requestBody, [])).toBe("😀😁");
  });

  it("is undefined when a piece is a file", () => {
    const requestBody: WebRequestBody = { raw: [{ bytes: utf8("a") }, { file: "/tmp/a.txt" }] };

    expect(toRequestBody(requestBody, [])).toBeUndefined();
  });
});

describe("newHttpRequestFromWebRequest", () => {
  it("records the request as it was sent, and says WebRequest captured it", () => {
    const httpRequest = newHttpRequestFromWebRequest(
      "tracing-session-1",
      2,
      "2026-01-01T00:00:00.000Z",
      {
        method: "POST",
        url: "https://sp.example.com/acs",
        requestBody: { formData: { SAMLResponse: ["abc"] } },
      },
      [{ name: "Content-Type", value: "application/x-www-form-urlencoded" }],
    );

    expect(httpRequest).toMatchObject({
      type: "Request",
      tracingSessionId: "tracing-session-1",
      tabId: 2,
      capturedBy: "WebRequest",
      observedAt: "2026-01-01T00:00:00.000Z",
      method: "POST",
      url: "https://sp.example.com/acs",
      headers: [{ name: "Content-Type", value: "application/x-www-form-urlencoded" }],
      body: "SAMLResponse=abc",
    });
    expect(httpRequest).not.toHaveProperty("fetchRequestId");
  });

  it("assigns a unique ID and transaction ID", () => {
    const make = () =>
      newHttpRequestFromWebRequest(
        "tracing-session-1",
        2,
        "2026-01-01T00:00:00.000Z",
        { method: "GET", url: "https://sp.example.com/", requestBody: undefined },
        [],
      );

    const [first, second] = [make(), make()];

    expect(first.id).not.toBe(second.id);
    expect(first.httpTransactionId).not.toBe(second.httpTransactionId);
  });
});

describe("newHttpResponseFromWebRequest", () => {
  it("records the status and the headers, with no body, in the transaction of the request", () => {
    const httpRequest = {
      httpTransactionId: "tx-1",
      url: "https://sp.example.com/a",
      method: "GET",
    } as HttpRequest;

    const httpResponse = newHttpResponseFromWebRequest(
      "tracing-session-1",
      2,
      "2026-01-01T00:00:01.000Z",
      {
        statusCode: 302,
        responseHeaders: [{ name: "Location", value: "https://idp.example.com/" }],
      },
      httpRequest,
    );

    expect(httpResponse).toMatchObject({
      type: "Response",
      tracingSessionId: "tracing-session-1",
      tabId: 2,
      capturedBy: "WebRequest",
      observedAt: "2026-01-01T00:00:01.000Z",
      httpTransactionId: "tx-1",
      url: "https://sp.example.com/a",
      method: "GET",
      statusCode: 302,
      headers: [{ name: "Location", value: "https://idp.example.com/" }],
      body: undefined,
    });
    expect(httpResponse).not.toHaveProperty("fetchRequestId");
  });
});
