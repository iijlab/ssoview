/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { Base64 } from "js-base64";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import {
  findHttpMessagesByHttpTransactionIds,
  findHttpMessagesByIds,
} from "@/core/http/http-message-repository.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { findSamlLogsBySsoTraceId } from "@/core/sso/saml-log-repository.ts";
import { type SsoTrace } from "@/core/sso/sso-trace.ts";
import { findAllSsoTraces } from "@/core/sso/sso-trace-repository.ts";
import { type TracingLifecycleEvent } from "@/core/tracing/tracing-event.ts";
import { findAllTracingLifecycleEvents } from "@/core/tracing/tracing-event-repository.ts";
import { type TracingSession } from "@/core/tracing/tracing-session.ts";
import { getTracingSessions } from "@/core/tracing/tracing-session-query.ts";
import { getSsoFlows } from "./get-sso-flows.ts";

vi.mock("@/core/tracing/tracing-session-query.ts", () => ({
  getTracingSessions: vi.fn(),
}));

vi.mock("@/core/sso/sso-trace-repository.ts", () => ({
  findAllSsoTraces: vi.fn(),
}));

vi.mock("@/core/sso/saml-log-repository.ts", () => ({
  findSamlLogsBySsoTraceId: vi.fn(),
}));

vi.mock("@/core/tracing/tracing-event-repository.ts", () => ({
  findAllTracingLifecycleEvents: vi.fn(),
}));

vi.mock("@/core/http/http-message-repository.ts", () => ({
  findHttpMessagesByIds: vi.fn(),
  findHttpMessagesByHttpTransactionIds: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();

  vi.mocked(getTracingSessions).mockResolvedValue([]);
  vi.mocked(findAllSsoTraces).mockResolvedValue([]);
  vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([]);
  vi.mocked(findAllTracingLifecycleEvents).mockResolvedValue([]);
  vi.mocked(findHttpMessagesByIds).mockResolvedValue([]);
  vi.mocked(findHttpMessagesByHttpTransactionIds).mockResolvedValue([]);
});

function mockHttpMessages(httpMessages: HttpMessage[]) {
  vi.mocked(findHttpMessagesByIds).mockResolvedValue(httpMessages);
  vi.mocked(findHttpMessagesByHttpTransactionIds).mockResolvedValue(httpMessages);
}

//
// Helpers
//

function makeSamlLog(overrides: Partial<SamlLog>): SamlLog {
  return {
    id: "saml-log-1",
    ssoTraceId: "sso-trace-1",
    httpMessageId: "msg-1",
    observedAt: "2026-01-01T00:00:00.000Z",
    serverHostname: "sp.example.com",
    action: "test action",
    type: "IncomingSamlAuthnRequest",
    ...overrides,
  } as SamlLog;
}

function makeSsoTrace(overrides: Partial<SsoTrace> = {}): SsoTrace {
  return {
    id: "sso-trace-1",
    tracingSessionId: "tracing-session-1",
    protocol: "saml",
    correlationKey: "correlation-key-1",
    ...overrides,
  };
}

function makeTracingSession(overrides: Partial<TracingSession> = {}): TracingSession {
  return {
    id: "tracing-session-1",
    imported: false,
    startedAt: "2026-01-01T00:00:00Z",
    endedAt: "2026-01-01T00:01:00Z",
    ...overrides,
  } as TracingSession;
}

//
// Tests
//

describe("getSsoFlows", () => {
  it("returns an empty array when no tracing session exists", async () => {
    expect(await getSsoFlows()).toEqual([]);
  });

  it("derives one SSO flow per SSO trace in the given order", async () => {
    vi.mocked(getTracingSessions).mockResolvedValue([
      makeTracingSession({ id: "tracing-session-2" }),
      makeTracingSession({ id: "tracing-session-1" }),
    ]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([
      makeSsoTrace({
        id: "sso-trace-2",
        tracingSessionId: "tracing-session-2",
        correlationKey: "correlation-key-2",
      }),
      makeSsoTrace({ id: "sso-trace-1", correlationKey: "correlation-key-1" }),
    ]);
    vi.mocked(findSamlLogsBySsoTraceId).mockImplementation(async (ssoTraceId) =>
      ssoTraceId === "sso-trace-1"
        ? [
            makeSamlLog({
              id: "saml-log-1",
              ssoTraceId: "sso-trace-1",
              action: "first action",
            }),
            makeSamlLog({
              id: "saml-log-2",
              ssoTraceId: "sso-trace-1",
              action: "second action",
            }),
          ]
        : [
            makeSamlLog({
              id: "saml-log-3",
              ssoTraceId: "sso-trace-2",
              action: "other action",
            }),
          ],
    );

    const result = await getSsoFlows();

    expect(result).not.toBeInstanceOf(Error);
    expect(result).toMatchObject([
      { id: "sso-trace-2", action: "other action" },
      { id: "sso-trace-1", action: "second action" },
    ]);
  });

  it("derives imported from the tracing session", async () => {
    vi.mocked(getTracingSessions).mockResolvedValue([
      makeTracingSession({ imported: true, importedAt: "2026-01-01T00:00:00Z" }),
    ]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([makeSsoTrace()]);
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([makeSamlLog({})]);

    expect(await getSsoFlows()).toMatchObject([{ imported: true, live: false }]);
  });

  it("sets live on the newest SSO trace of the ongoing tracing session", async () => {
    vi.mocked(getTracingSessions).mockResolvedValue([makeTracingSession({ endedAt: undefined })]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([
      makeSsoTrace({ id: "sso-trace-2", correlationKey: "correlation-key-2" }),
      makeSsoTrace({ id: "sso-trace-1", correlationKey: "correlation-key-1" }),
    ]);
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([makeSamlLog({})]);

    expect(await getSsoFlows()).toMatchObject([
      { id: "sso-trace-2", live: true },
      { id: "sso-trace-1", live: false },
    ]);
  });

  it("sets live on the newest SSO trace of the ongoing tracing session, not of an import", async () => {
    vi.mocked(getTracingSessions).mockResolvedValue([
      makeTracingSession({
        id: "tracing-session-2",
        imported: true,
        importedAt: "2026-01-01T00:02:00Z",
      }),
      makeTracingSession({ id: "tracing-session-1", endedAt: undefined }),
    ]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([
      makeSsoTrace({
        id: "sso-trace-2",
        tracingSessionId: "tracing-session-2",
        correlationKey: "correlation-key-2",
      }),
      makeSsoTrace({ id: "sso-trace-1", correlationKey: "correlation-key-1" }),
    ]);
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([makeSamlLog({})]);

    expect(await getSsoFlows()).toMatchObject([
      { id: "sso-trace-2", live: false },
      { id: "sso-trace-1", live: true },
    ]);
  });

  it("does not set live when the tracing session has ended", async () => {
    vi.mocked(getTracingSessions).mockResolvedValue([makeTracingSession()]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([makeSsoTrace()]);
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([makeSamlLog({})]);

    expect(await getSsoFlows()).toMatchObject([{ live: false }]);
  });

  it("skips an SSO trace whose tracing session is missing with a warning", async () => {
    const consoleWarn = vi.spyOn(console, "warn");
    vi.mocked(getTracingSessions).mockResolvedValue([
      makeTracingSession({ id: "tracing-session-2" }),
    ]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([makeSsoTrace()]);

    expect(await getSsoFlows()).toEqual([]);
    expect(consoleWarn).toHaveBeenCalledOnce();
    expect(findSamlLogsBySsoTraceId).not.toHaveBeenCalled();
  });

  it("propagates an error from the tracing session query", async () => {
    const error = new Error("error");
    vi.mocked(getTracingSessions).mockResolvedValue(error);

    expect(await getSsoFlows()).toBe(error);
  });

  it("propagates an error from the SSO trace store", async () => {
    const error = new Error("error");
    vi.mocked(getTracingSessions).mockResolvedValue([makeTracingSession()]);
    vi.mocked(findAllSsoTraces).mockResolvedValue(error);

    expect(await getSsoFlows()).toBe(error);
  });

  it("fails a flow whose AuthnRequest the IdP answered with an error page", async () => {
    vi.mocked(getTracingSessions).mockResolvedValue([makeTracingSession()]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([makeSsoTrace()]);
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([
      makeSamlLog({ type: "OutgoingSamlAuthnRequest", httpMessageId: "msg-3" }),
    ]);
    mockHttpMessages([
      { id: "msg-3", type: "Request", httpTransactionId: "tx-3" } as HttpMessage,
      {
        id: "msg-3-response",
        type: "Response",
        httpTransactionId: "tx-3",
        observedAt: "2026-01-01T00:00:02.000Z",
        statusCode: 400,
      } as HttpMessage,
    ]);

    expect(await getSsoFlows()).toMatchObject([
      { status: "failed", endedAt: "2026-01-01T00:00:02.000Z", idpHttpErrorStatusCode: 400 },
    ]);
  });

  it("propagates an error from the log store", async () => {
    const error = new Error("error");
    vi.mocked(getTracingSessions).mockResolvedValue([makeTracingSession()]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([makeSsoTrace()]);
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue(error);

    expect(await getSsoFlows()).toBe(error);
  });
});

describe("getSsoFlows on a recording that stopped before the flow completed", () => {
  const tabId = 1;
  const recordingEndedEarlyWarning = "Recording ended early";

  function makeTracingLifecycleEvents(
    debuggingStopped: { detachedBy: "self" } | { detachedBy: "chrome"; detachReason: string },
  ): TracingLifecycleEvent[] {
    return [
      { id: "event-1", recordedAt: "2025-12-31T23:59:59.000Z", type: "TracingStarted" },
      { id: "event-2", recordedAt: "2025-12-31T23:59:59.000Z", type: "TabTracingStarted", tabId },
      { id: "event-3", recordedAt: "2025-12-31T23:59:59.000Z", type: "DebuggingStarted", tabId },
      {
        id: "event-4",
        recordedAt: "2026-01-01T00:00:01.000Z",
        type: "DebuggingStopped",
        tabId,
        ...debuggingStopped,
      },
      { id: "event-5", recordedAt: "2026-01-01T00:00:01.000Z", type: "TabTracingStopped", tabId },
      { id: "event-6", recordedAt: "2026-01-01T00:00:01.000Z", type: "TracingStopped" },
    ];
  }

  beforeEach(() => {
    vi.mocked(getTracingSessions).mockResolvedValue([makeTracingSession()]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([makeSsoTrace()]);
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([
      makeSamlLog({ type: "UnauthenticatedResourceRequest" }),
      makeSamlLog({}),
    ]);
    mockHttpMessages([{ id: "msg-1", tabId } as HttpMessage]);
  });

  it("warns on a flow in progress when Chrome detached the tab", async () => {
    vi.mocked(findAllTracingLifecycleEvents).mockResolvedValue(
      makeTracingLifecycleEvents({ detachedBy: "chrome", detachReason: "target_closed" }),
    );

    expect(await getSsoFlows()).toMatchObject([
      { status: "in_progress", warning: [recordingEndedEarlyWarning] },
    ]);
  });

  it("propagates an error from the tracing lifecycle event store", async () => {
    const error = new Error("error");
    vi.mocked(findAllTracingLifecycleEvents).mockResolvedValue(error);

    expect(await getSsoFlows()).toBe(error);
  });

  it("propagates an error from the HTTP message store", async () => {
    const error = new Error("error");
    vi.mocked(findAllTracingLifecycleEvents).mockResolvedValue(
      makeTracingLifecycleEvents({ detachedBy: "chrome", detachReason: "target_closed" }),
    );
    vi.mocked(findHttpMessagesByIds).mockResolvedValue(error);

    expect(await getSsoFlows()).toBe(error);
  });
});

describe("getSsoFlows on a flow signed with SHA-1", () => {
  const samlResponseXml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="id-2" InResponseTo="id-1" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
    <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
      <ds:SignedInfo>
        <ds:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>
      </ds:SignedInfo>
    </ds:Signature>
    <samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>
  </samlp:Response>`;

  it("warns about the signature algorithm from the HTTP message it reads", async () => {
    vi.mocked(getTracingSessions).mockResolvedValue([makeTracingSession()]);
    vi.mocked(findAllSsoTraces).mockResolvedValue([makeSsoTrace()]);
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([
      makeSamlLog({
        type: "IncomingSamlResponse",
        httpMessageId: "msg-4",
        hasInResponseTo: false,
        samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Success",
      }),
      makeSamlLog({
        type: "OutgoingSamlResponse",
        httpMessageId: "msg-5",
        hasInResponseTo: false,
        samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Success",
      }),
    ]);
    mockHttpMessages([
      {
        id: "msg-5",
        type: "Request",
        method: "POST",
        url: "https://sp.example.com/saml/acs",
        body: new URLSearchParams({ SAMLResponse: Base64.encode(samlResponseXml) }).toString(),
      } as HttpMessage,
    ]);

    expect(await getSsoFlows()).toMatchObject([{ warning: ["Weak signature algorithm"] }]);
  });
});
