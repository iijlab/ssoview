/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { Base64 } from "js-base64";
import {
  getHeaderValue,
  type HttpMessage,
  type HttpRequest,
  type HttpRequestContent,
  type HttpResponse,
  type HttpResponseContent,
  type HttpTransaction,
  isHeaderEntryArray,
  newHttpTransaction,
} from "@/core/http/http-message.ts";
import { isObject } from "@/shared/type-guard.ts";

export type HttpArchiveJson = string;

// HAR 1.2: http://www.softwareishard.com/blog/har-12-spec/
export type HttpArchive = {
  log: {
    version: "1.2";
    creator: { name: string; version: string };
    entries: HttpArchiveEntry[];
  };
};

type HttpArchiveEntry = {
  startedDateTime: string;
  time: number;
  request: {
    method: string;
    url: string;
    httpVersion: string;
    cookies: [];
    headers: HttpArchiveNameValue[];
    queryString: HttpArchiveNameValue[];
    postData?: { mimeType: string; text: string };
    headersSize: -1;
    bodySize: -1;
  };
  response: {
    status: number;
    statusText: string;
    httpVersion: string;
    cookies: [];
    headers: HttpArchiveNameValue[];
    content: { size: number; mimeType: string; text?: string };
    redirectURL: string;
    headersSize: -1;
    bodySize: -1;
  };
  cache: Record<string, never>;
  timings: { send: 0; wait: number; receive: 0 };
};

type HttpArchiveNameValue = { name: string; value: string };

export function newHttpArchive(httpMessages: HttpMessage[], creatorVersion: string): HttpArchive {
  const httpResponses = new Map(
    httpMessages
      .filter((m): m is HttpResponse => m.type === "Response")
      .map((m) => [m.httpTransactionId, m]),
  );
  return {
    log: {
      version: "1.2",
      creator: { name: "SSOView", version: creatorVersion },
      entries: httpMessages
        .filter((m): m is HttpRequest => m.type === "Request")
        .map((m) => newHttpArchiveEntry(m, httpResponses.get(m.httpTransactionId))),
    },
  };
}

function newHttpArchiveEntry(
  httpRequest: HttpRequest,
  httpResponse: HttpResponse | undefined,
): HttpArchiveEntry {
  const time =
    httpResponse === undefined
      ? 0
      : Math.max(0, Date.parse(httpResponse.observedAt) - Date.parse(httpRequest.observedAt));
  return {
    startedDateTime: httpRequest.observedAt,
    time,
    request: {
      method: httpRequest.method,
      url: httpRequest.url,
      httpVersion: "",
      cookies: [],
      headers: httpRequest.headers,
      queryString: [...(URL.parse(httpRequest.url)?.searchParams ?? [])].map(([name, value]) => ({
        name,
        value,
      })),
      ...(httpRequest.body === undefined || httpRequest.body === ""
        ? {}
        : {
            postData: {
              mimeType: getHeaderValue(httpRequest, "Content-Type") ?? "",
              text: httpRequest.body,
            },
          }),
      headersSize: -1,
      bodySize: -1,
    },
    response: newHttpArchiveResponse(httpResponse),
    cache: {},
    timings: { send: 0, wait: time, receive: 0 },
  };
}

// Like Chrome DevTools, status 0 stands for a request that got no response.
const NO_RESPONSE_STATUS = 0;

function newHttpArchiveResponse(
  httpResponse: HttpResponse | undefined,
): HttpArchiveEntry["response"] {
  const response: Pick<
    HttpArchiveEntry["response"],
    "statusText" | "httpVersion" | "cookies" | "headersSize" | "bodySize"
  > = { statusText: "", httpVersion: "", cookies: [], headersSize: -1, bodySize: -1 };
  if (httpResponse === undefined) {
    return {
      ...response,
      status: NO_RESPONSE_STATUS,
      headers: [],
      content: { size: 0, mimeType: "" },
      redirectURL: "",
    };
  }

  return {
    ...response,
    status: httpResponse.statusCode,
    headers: httpResponse.headers,
    content: {
      size:
        httpResponse.body === undefined ? 0 : new TextEncoder().encode(httpResponse.body).length,
      mimeType: getHeaderValue(httpResponse, "Content-Type") ?? "",
      ...(httpResponse.body === undefined ? {} : { text: httpResponse.body }),
    },
    redirectURL: getHeaderValue(httpResponse, "Location") ?? "",
  };
}

export function toHttpArchiveJson(httpArchive: HttpArchive): HttpArchiveJson {
  return JSON.stringify(httpArchive);
}

export type ArchivedHttpTransaction = {
  httpRequest: HttpRequestContent;
  httpResponse: HttpResponseContent | undefined;
};

export function parseHttpArchiveJson(
  httpArchiveJson: HttpArchiveJson,
): ArchivedHttpTransaction[] | Error {
  let httpArchive: unknown;
  try {
    httpArchive = JSON.parse(httpArchiveJson);
  } catch (err) {
    return new Error("Failed to parse HTTP archive", { cause: err });
  }

  if (
    !isObject(httpArchive) ||
    !isObject(httpArchive.log) ||
    !Array.isArray(httpArchive.log.entries)
  ) {
    return new Error("Invalid HTTP archive");
  }

  const archivedHttpTransactions: ArchivedHttpTransaction[] = [];
  for (const entry of httpArchive.log.entries) {
    const archivedHttpTransaction = parseHttpArchiveEntry(entry);
    if (archivedHttpTransaction === undefined) {
      return new Error("Invalid HTTP archive");
    }
    archivedHttpTransactions.push(archivedHttpTransaction);
  }
  return archivedHttpTransactions;
}

export function newHttpTransactions(
  archivedHttpTransactions: ArchivedHttpTransaction[],
  tracingSessionId: string,
): HttpTransaction[] {
  return archivedHttpTransactions.map(({ httpRequest, httpResponse }) =>
    newHttpTransaction(tracingSessionId, httpRequest, httpResponse),
  );
}

function parseHttpArchiveEntry(u: unknown): ArchivedHttpTransaction | undefined {
  if (
    !isObject(u) ||
    typeof u.startedDateTime !== "string" ||
    typeof u.time !== "number" ||
    !isObject(u.request) ||
    typeof u.request.method !== "string" ||
    typeof u.request.url !== "string" ||
    !URL.canParse(u.request.url) ||
    !isHeaderEntryArray(u.request.headers) ||
    !isObject(u.response) ||
    typeof u.response.status !== "number" ||
    !isHeaderEntryArray(u.response.headers) ||
    !isObject(u.response.content)
  ) {
    return undefined;
  }

  const startedAt = Date.parse(u.startedDateTime);
  const respondedAt = startedAt + Math.max(0, u.time);
  const requestBody = extractRequestBody(u.request.postData);
  if (!isValidTime(startedAt) || !isValidTime(respondedAt) || requestBody instanceof Error) {
    return undefined;
  }

  const httpRequest = {
    observedAt: new Date(startedAt).toISOString(),
    url: u.request.url,
    method: u.request.method,
    headers: u.request.headers.map(({ name, value }) => ({ name, value })),
    body: requestBody,
  };
  if (u.response.status === NO_RESPONSE_STATUS) {
    return { httpRequest, httpResponse: undefined };
  }

  const responseBody = extractResponseBody(u.response.content);
  if (responseBody instanceof Error) {
    return undefined;
  }

  return {
    httpRequest,
    httpResponse: {
      observedAt: new Date(respondedAt).toISOString(),
      headers: u.response.headers.map(({ name, value }) => ({ name, value })),
      body: responseBody,
      statusCode: u.response.status,
    },
  };
}

function isValidTime(time: number): boolean {
  return !Number.isNaN(new Date(time).getTime());
}

function extractRequestBody(postData: unknown): string | Error {
  if (isNullish(postData)) {
    return "";
  } else if (!isObject(postData)) {
    return new Error("Invalid request body");
  }

  const { text, params } = postData;
  if (typeof text === "string" && text !== "") {
    return text;
  } else if (!isNullish(text) && typeof text !== "string") {
    return new Error("Invalid request body");
  }

  if (isNullish(params)) {
    return "";
  } else if (!Array.isArray(params)) {
    return new Error("Invalid request body");
  }

  const searchParams = new URLSearchParams();
  for (const param of params) {
    if (
      !isObject(param) ||
      typeof param.name !== "string" ||
      !(isNullish(param.value) || typeof param.value === "string")
    ) {
      return new Error("Invalid request body");
    }
    searchParams.append(param.name, param.value ?? "");
  }
  return searchParams.toString();
}

function extractResponseBody(content: Record<string, unknown>): string | undefined | Error {
  const { text, encoding } = content;
  if (isNullish(text)) {
    return undefined;
  } else if (typeof text !== "string" || !(isNullish(encoding) || typeof encoding === "string")) {
    return new Error("Invalid response content");
  } else if (encoding !== "base64") {
    return text;
  } else if (!Base64.isValid(text)) {
    return new Error("Invalid base64 response content");
  }

  return Base64.decode(text);
}

function isNullish(u: unknown): u is null | undefined {
  return u === null || u === undefined;
}
