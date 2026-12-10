/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { type HttpRequest, type HttpResponse } from "@/core/http/http-message.ts";
import { type SamlLog, isSamlLog } from "@/core/sso/saml-log.ts";
import { type SsoTrace, isSsoTrace } from "@/core/sso/sso-trace.ts";
import {
  getAllSessionStorageKeys,
  getSessionStorageItems,
  setSessionStorageItem,
} from "@/shared/chrome-storage.ts";
import { recordSamlLog } from "./saml-log-recorder.ts";

vi.mock("@/shared/chrome-storage.ts", () => ({
  getAllSessionStorageKeys: vi.fn(),
  getSessionStorageItems: vi.fn(),
  setSessionStorageItem: vi.fn(),
}));

let storage: Record<string, unknown>;

beforeEach(() => {
  vi.resetAllMocks();

  storage = {};
  vi.mocked(getAllSessionStorageKeys).mockImplementation(async () => Object.keys(storage));
  vi.mocked(getSessionStorageItems).mockImplementation(async (keys) =>
    Object.fromEntries(keys.filter((k) => k in storage).map((k) => [k, storage[k]])),
  );
  vi.mocked(setSessionStorageItem).mockImplementation(async (key, value) => {
    storage[key] = value;
  });
});

function savedSsoTraces(): SsoTrace[] {
  return Object.values(storage).filter((v): v is SsoTrace => isSsoTrace(v));
}

function savedSamlLogs(): SamlLog[] {
  return Object.values(storage)
    .filter((v): v is SamlLog => isSamlLog(v))
    .toSorted((a, b) => (a.id < b.id ? -1 : 1));
}

function makeRequest(): HttpRequest {
  return {
    id: "msg-0",
    observedAt: "2025-12-31T23:59:59Z",
    type: "Request",
    fetchRequestId: "req-1",
    headers: [],
    url: "https://sp.example.com/resource",
    method: "GET",
    body: "",
  } as unknown as HttpRequest;
}

function makeResponse(): HttpResponse {
  return {
    id: "msg-1",
    observedAt: "2026-01-01T00:00:00Z",
    type: "Response",
    fetchRequestId: "req-1",
    headers: [{ name: "Date", value: "Thu, 01 Jan 2026 00:00:00 GMT" }],
    url: "https://sp.example.com/login",
    method: "GET",
    statusCode: 200,
    body: "",
  } as unknown as HttpResponse;
}

describe("recordSamlLog", () => {
  it("creates an SSO trace for an unknown correlation key and saves the log", async () => {
    const result = await recordSamlLog(
      "tracing-session-1",
      { type: "AuthenticatedResourceResponse", correlationKey: "correlation-key-1" },
      makeResponse(),
    );

    expect(result).toEqual(savedSsoTraces()[0]);
    expect(savedSsoTraces()).toEqual([
      expect.objectContaining({
        tracingSessionId: "tracing-session-1",
        protocol: "saml",
        correlationKey: "correlation-key-1",
      }),
    ]);
    const samlLogs = savedSamlLogs();
    expect(samlLogs).toHaveLength(1);
    expect(samlLogs[0]).toMatchObject({ ssoTraceId: savedSsoTraces()[0]!.id });
  });

  it("saves the UnauthenticatedResourceRequest log before the IncomingSamlAuthnRequest log", async () => {
    const pairedHttpRequest = makeRequest();

    const result = await recordSamlLog(
      "tracing-session-1",
      { type: "IncomingSamlAuthnRequest", correlationKey: "correlation-key-1" },
      makeResponse(),
      pairedHttpRequest,
    );

    expect(result).toEqual(savedSsoTraces()[0]);
    const samlLogs = savedSamlLogs();
    expect(samlLogs.map((l) => l.type)).toEqual([
      "UnauthenticatedResourceRequest",
      "IncomingSamlAuthnRequest",
    ]);
    expect(samlLogs[0]).toMatchObject({
      ssoTraceId: savedSsoTraces()[0]!.id,
      httpMessageId: pairedHttpRequest.id,
      observedAt: pairedHttpRequest.observedAt,
      serverHostname: "sp.example.com",
      action: "User Agent requests a secured resource at Service Provider",
    });
  });

  it("skips the UnauthenticatedResourceRequest log when the paired request is missing", async () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await recordSamlLog(
      "tracing-session-1",
      { type: "IncomingSamlAuthnRequest", correlationKey: "correlation-key-1" },
      makeResponse(),
    );

    expect(savedSamlLogs().map((l) => l.type)).toEqual(["IncomingSamlAuthnRequest"]);
    expect(consoleWarn).toHaveBeenCalledOnce();
  });

  it("does not create an UnauthenticatedResourceRequest log for types other than IncomingSamlAuthnRequest", async () => {
    await recordSamlLog(
      "tracing-session-1",
      { type: "AuthenticatedResourceResponse", correlationKey: "correlation-key-1" },
      makeResponse(),
      makeRequest(),
    );

    expect(savedSamlLogs().map((l) => l.type)).toEqual(["AuthenticatedResourceResponse"]);
  });

  it("returns an error when the UnauthenticatedResourceRequest log cannot be built", async () => {
    const pairedHttpRequest = { ...makeRequest(), url: "not a url" } as HttpRequest;

    const result = await recordSamlLog(
      "tracing-session-1",
      { type: "IncomingSamlAuthnRequest", correlationKey: "correlation-key-1" },
      makeResponse(),
      pairedHttpRequest,
    );

    expect(result).toBeInstanceOf(Error);
    expect(savedSamlLogs()).toEqual([]);
  });

  it("reuses the SSO trace of the same correlation key", async () => {
    const samlSignal = {
      type: "IncomingSamlAuthnRequest",
      correlationKey: "correlation-key-1",
    } as const;
    const first = await recordSamlLog(
      "tracing-session-1",
      samlSignal,
      makeResponse(),
      makeRequest(),
    );
    const second = await recordSamlLog(
      "tracing-session-1",
      { type: "AuthenticatedResourceResponse", correlationKey: "correlation-key-1" },
      makeResponse(),
    );

    expect(savedSsoTraces()).toHaveLength(1);
    expect(second).toEqual(first);
  });

  it("creates an SSO trace per tracing session", async () => {
    const samlSignal = {
      type: "IncomingSamlAuthnRequest",
      correlationKey: "correlation-key-1",
    } as const;
    await recordSamlLog("tracing-session-1", samlSignal, makeResponse(), makeRequest());
    await recordSamlLog("tracing-session-2", samlSignal, makeResponse(), makeRequest());

    expect(savedSsoTraces().map((f) => f.tracingSessionId)).toEqual([
      "tracing-session-1",
      "tracing-session-2",
    ]);
  });

  it("returns an error when the log cannot be built", async () => {
    const httpResponse = { ...makeResponse(), url: "not a url" } as HttpResponse;

    const result = await recordSamlLog(
      "tracing-session-1",
      { type: "IncomingSamlAuthnRequest", correlationKey: "correlation-key-1" },
      httpResponse,
      makeRequest(),
    );

    expect(result).toBeInstanceOf(Error);
  });

  it("propagates an error from the storage", async () => {
    const error = new Error("error");
    vi.mocked(setSessionStorageItem).mockResolvedValue(error);

    const result = await recordSamlLog(
      "tracing-session-1",
      { type: "AuthenticatedResourceResponse", correlationKey: "correlation-key-1" },
      makeResponse(),
    );

    expect(result).toBe(error);
  });
});
