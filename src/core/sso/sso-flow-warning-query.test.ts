/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import { deriveSsoFlowFromSamlLogs } from "@/core/sso/saml-flow-factory.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { deriveSsoFlowWarnings } from "@/core/sso/sso-flow-warning-query.ts";
import { type SsoTrace } from "@/core/sso/sso-trace.ts";
import { type TracingLifecycleEvent } from "@/core/tracing/tracing-event.ts";
import { type TracingSession } from "@/core/tracing/tracing-session.ts";

const tabId = 1;
const successStatusCode = "urn:oasis:names:tc:SAML:2.0:status:Success";

function makeSamlLog(overrides: Partial<SamlLog>): SamlLog {
  const type = overrides.type ?? "IncomingSamlAuthnRequest";
  return {
    id: "saml-log-1",
    ssoTraceId: "sso-trace-1",
    httpMessageId: `msg-${type}`,
    observedAt: "2026-01-01T00:00:00.000Z",
    serverHostname: "sp.example.com",
    action: "test action",
    type,
    ...overrides,
  } as SamlLog;
}

function makeHttpMessage(samlLog: SamlLog, { tabId: messageTabId = tabId } = {}): HttpMessage {
  return { id: samlLog.httpMessageId, tabId: messageTabId } as HttpMessage;
}

const ssoTrace: SsoTrace = {
  id: "sso-trace-1",
  tracingSessionId: "tracing-session-1",
  protocol: "saml",
  correlationKey: "correlation-key-1",
};

function makeTracingSession(imported: boolean): TracingSession {
  return {
    id: "tracing-session-1",
    imported,
    startedAt: "2026-01-01T00:00:00Z",
    endedAt: "2026-01-01T00:01:00Z",
    ...(imported ? { importedAt: "2026-01-01T00:02:00Z" } : {}),
  } as TracingSession;
}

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
  ];
}

const chromeDetachedTracingLifecycleEvents = makeTracingLifecycleEvents({
  detachedBy: "chrome",
  detachReason: "target_closed",
});

const resourceRequestSamlLog = makeSamlLog({ type: "UnauthenticatedResourceRequest" });
const authnRequestSamlLog = makeSamlLog({ type: "IncomingSamlAuthnRequest" });
const inProgressSamlLogs = [resourceRequestSamlLog, authnRequestSamlLog];

// The first SAML log comes from another tab, so only the last one decides the warning.
const inProgressHttpMessages = [
  makeHttpMessage(resourceRequestSamlLog, { tabId: tabId + 1 }),
  makeHttpMessage(authnRequestSamlLog),
];

const succeededSamlLogs = [
  makeSamlLog({ type: "UnauthenticatedResourceRequest" }),
  makeSamlLog({ type: "IncomingSamlAuthnRequest" }),
  makeSamlLog({ type: "OutgoingSamlAuthnRequest" }),
  makeSamlLog({ type: "IncomingSamlResponse", samlStatusCode: successStatusCode }),
  makeSamlLog({ type: "OutgoingSamlResponse", samlStatusCode: successStatusCode }),
  makeSamlLog({ type: "AuthenticatedResourceResponse" }),
];

const missingSamlLogs = [makeSamlLog({ type: "OutgoingSamlAuthnRequest" })];

function derive(
  samlLogs: SamlLog[],
  options: {
    imported?: boolean;
    httpMessages?: HttpMessage[];
    tracingLifecycleEvents?: TracingLifecycleEvent[];
  },
) {
  const httpMessages = options.httpMessages ?? samlLogs.map((l) => makeHttpMessage(l));
  const derivedSsoFlow = deriveSsoFlowFromSamlLogs(
    ssoTrace,
    makeTracingSession(options.imported ?? false),
    samlLogs,
    httpMessages,
  );
  return deriveSsoFlowWarnings(
    derivedSsoFlow,
    samlLogs,
    httpMessages,
    options.tracingLifecycleEvents ?? [],
  );
}

describe("deriveSsoFlowWarnings", () => {
  it("returns no warning for a flow without a problem", () => {
    expect(derive(succeededSamlLogs, {})).toEqual([]);
  });

  it("warns that the recording ended early when Chrome detached the tab of a flow in progress", () => {
    expect(
      derive(inProgressSamlLogs, {
        httpMessages: inProgressHttpMessages,
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual(["Recording ended early"]);
  });

  it("does not warn when SSOView detached the tab", () => {
    expect(
      derive(inProgressSamlLogs, {
        httpMessages: inProgressHttpMessages,
        tracingLifecycleEvents: makeTracingLifecycleEvents({ detachedBy: "self" }),
      }),
    ).toEqual([]);
  });

  it("does not warn when the tab is still being recorded", () => {
    expect(
      derive(inProgressSamlLogs, {
        httpMessages: inProgressHttpMessages,
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents.slice(0, 3),
      }),
    ).toEqual([]);
  });

  it("does not warn on a flow that succeeded", () => {
    expect(
      derive(succeededSamlLogs, {
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual([]);
  });

  it("does not warn on an imported flow", () => {
    expect(
      derive(inProgressSamlLogs, {
        imported: true,
        httpMessages: inProgressHttpMessages,
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual([]);
  });

  it("does not warn when the HTTP message of the last SAML log is not given", () => {
    expect(
      derive(inProgressSamlLogs, {
        httpMessages: [],
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual([]);
  });

  it("does not warn when no SAML log exists", () => {
    expect(derive([], { tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents })).toEqual(
      [],
    );
  });

  it("warns that some messages were not recorded when a message before the last one is missing", () => {
    expect(derive(missingSamlLogs, {})).toEqual(["Some messages not recorded"]);
  });

  it("puts the warning about the recording ending early first", () => {
    expect(
      derive(missingSamlLogs, {
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual(["Recording ended early", "Some messages not recorded"]);
  });

  it("warns only about missing messages on an imported flow", () => {
    expect(
      derive(missingSamlLogs, {
        imported: true,
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual(["Some messages not recorded"]);
  });
});
