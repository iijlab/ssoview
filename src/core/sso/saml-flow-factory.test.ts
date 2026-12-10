/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { type SsoTrace } from "@/core/sso/sso-trace.ts";
import { type TracingSession } from "@/core/tracing/tracing-session.ts";
import { deriveSsoFlowFromSamlLogs } from "./saml-flow-factory.ts";

//
// Helpers
//

function makeSamlLog(overrides: Partial<SamlLog>): SamlLog {
  const base = {
    id: "saml-log-1",
    ssoTraceId: "sso-trace-1",
    httpMessageId: "msg-1",
    observedAt: "2026-01-01T00:00:00.000Z",
    serverHostname: "sp.example.com",
    action: "test action",
    type: "IncomingSamlAuthnRequest",
    ...overrides,
  };

  if (base.type === "IncomingSamlResponse" || base.type === "OutgoingSamlResponse") {
    return {
      samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Success",
      ...base,
    } as SamlLog;
  }

  return base as SamlLog;
}

const ssoTrace: SsoTrace = {
  id: "sso-trace-1",
  tracingSessionId: "tracing-session-1",
  protocol: "saml",
  correlationKey: "correlation-key-1",
};

const tracingSession: TracingSession = {
  id: "tracing-session-1",
  imported: false,
  startedAt: "2026-01-01T00:00:00Z",
};

//
// Tests
//

describe("deriveSsoFlowFromSamlLogs", () => {
  it("derives SSO flow from a single log", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({
          type: "IncomingSamlAuthnRequest",
          action: "Service Provider issues SAML AuthnRequest",
        }),
      ],
      [],
    );

    expect(result).toMatchObject({
      id: "sso-trace-1",
      protocol: "saml",
      imported: false,
      live: false,
      startedAt: "2026-01-01T00:00:00.000Z",
      sp: "sp.example.com",
      status: "in_progress",
      action: "Service Provider issues SAML AuthnRequest",
    });
    expect(result.idp).toBeUndefined();
  });

  it("sets status to in_progress before the AuthenticatedResourceResponse", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlAuthnRequest" }),
        makeSamlLog({ type: "OutgoingSamlAuthnRequest" }),
        makeSamlLog({ type: "IncomingSamlResponse" }),
      ],
      [],
    );

    expect(result).toMatchObject({ status: "in_progress" });
  });

  it("sets status to succeeded when an AuthenticatedResourceResponse log is present", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlAuthnRequest" }),
        makeSamlLog({ type: "AuthenticatedResourceResponse" }),
      ],
      [],
    );

    expect(result).toMatchObject({ status: "succeeded" });
  });

  it("sets status to failed when the samlStatusCode is not Success", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlAuthnRequest" }),
        makeSamlLog({
          type: "IncomingSamlResponse",
          samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Requester",
        }),
        makeSamlLog({ type: "AuthenticatedResourceResponse" }),
      ],
      [],
    );

    expect(result).toMatchObject({ status: "failed" });
  });

  it("sets status to failed when only the OutgoingSamlResponse samlStatusCode is not Success", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({
          type: "OutgoingSamlResponse",
          samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Responder",
        }),
        makeSamlLog({ type: "AuthenticatedResourceResponse" }),
      ],
      [],
    );

    expect(result).toMatchObject({ status: "failed" });
  });

  it("keeps endedAt at the failure when later logs follow", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({
          type: "IncomingSamlResponse",
          samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Responder",
          observedAt: "2026-01-01T00:00:04.000Z",
        }),
        makeSamlLog({
          type: "OutgoingSamlResponse",
          samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Responder",
          observedAt: "2026-01-01T00:00:05.000Z",
        }),
        makeSamlLog({
          type: "AuthenticatedResourceResponse",
          observedAt: "2026-01-01T00:00:06.000Z",
        }),
      ],
      [],
    );

    expect(result).toMatchObject({ status: "failed", endedAt: "2026-01-01T00:00:04.000Z" });
  });

  it("sets startedAt and endedAt from the observedAt", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({
          type: "IncomingSamlAuthnRequest",
          observedAt: "2026-01-01T00:00:00.000Z",
        }),
        makeSamlLog({
          type: "AuthenticatedResourceResponse",
          observedAt: "2026-01-01T00:00:05.000Z",
        }),
      ],
      [],
    );

    expect(result).toMatchObject({
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: "2026-01-01T00:00:05.000Z",
    });
  });

  it("does not set endedAt when status is in_progress", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({
          type: "IncomingSamlAuthnRequest",
          observedAt: "2026-01-01T00:00:00.000Z",
        }),
      ],
      [],
    );

    expect(result).toMatchObject({ startedAt: "2026-01-01T00:00:00.000Z" });
    expect(result.endedAt).toBeUndefined();
  });

  it("assigns the serverHostname to sp or idp by the type", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlAuthnRequest", serverHostname: "sp.example.com" }),
        makeSamlLog({ type: "OutgoingSamlAuthnRequest", serverHostname: "idp.example.org" }),
        makeSamlLog({ type: "OutgoingSamlResponse", serverHostname: "second-sp.com" }),
      ],
      [],
    );

    expect(result).toMatchObject({ sp: "sp.example.com", idp: "idp.example.org" });
  });

  it("sets initiator to sp when the Response has InResponseTo", () => {
    const ssoFlow = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlAuthnRequest" }),
        makeSamlLog({ type: "OutgoingSamlAuthnRequest" }),
        makeSamlLog({ type: "IncomingSamlResponse", hasInResponseTo: true }),
        makeSamlLog({ type: "OutgoingSamlResponse", hasInResponseTo: true }),
        makeSamlLog({ type: "AuthenticatedResourceResponse" }),
      ],
      [],
    );

    expect(ssoFlow).toMatchObject({ initiator: "sp" });
  });

  it("sets initiator to idp when the Response has no InResponseTo", () => {
    const ssoFlow = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlResponse", hasInResponseTo: false }),
        makeSamlLog({ type: "OutgoingSamlResponse", hasInResponseTo: false }),
        makeSamlLog({ type: "AuthenticatedResourceResponse" }),
      ],
      [],
    );

    expect(ssoFlow).toMatchObject({ initiator: "idp" });
  });

  it("sets initiator to sp without AuthnRequest logs when the Response has InResponseTo", () => {
    const ssoFlow = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [makeSamlLog({ type: "OutgoingSamlResponse", hasInResponseTo: true })],
      [],
    );

    expect(ssoFlow).toMatchObject({ initiator: "sp" });
  });

  it("leaves initiator undefined before a Response log", () => {
    const ssoFlow = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlAuthnRequest" }),
        makeSamlLog({ type: "OutgoingSamlAuthnRequest" }),
      ],
      [],
    );

    expect(ssoFlow.initiator).toBeUndefined();
  });

  it("leaves the initiator unknown for an older Response log", () => {
    const ssoFlow = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [makeSamlLog({ type: "IncomingSamlResponse" })],
      [],
    );

    expect(ssoFlow.initiator).toBeUndefined();
  });

  it("sets action to the last log's action", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlAuthnRequest", action: "first action" }),
        makeSamlLog({ type: "OutgoingSamlAuthnRequest", action: "second action" }),
        makeSamlLog({ type: "IncomingSamlResponse", action: "third action" }),
      ],
      [],
    );

    expect(result).toMatchObject({ action: "third action" });
  });

  it("uses the SSO trace ID as the SSO flow ID", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [makeSamlLog({ type: "IncomingSamlAuthnRequest" })],
      [],
    );

    expect(result).toMatchObject({ id: "sso-trace-1", imported: false });
  });

  it("derives imported from the tracing session", () => {
    const importedTracingSession: TracingSession = {
      id: "tracing-session-1",
      imported: true,
      importedAt: "2026-01-01T00:00:00Z",
    };

    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      importedTracingSession,
      [makeSamlLog({ type: "IncomingSamlAuthnRequest" })],
      [],
    );

    expect(result).toMatchObject({ imported: true });
  });
});

describe("an error response from the IdP", () => {
  const authnRequestSamlLog = makeSamlLog({
    type: "OutgoingSamlAuthnRequest",
    httpMessageId: "authn-request",
    observedAt: "2026-01-01T00:00:01.000Z",
    serverHostname: "idp.example.org",
  });
  const samlLogs = [
    makeSamlLog({ type: "IncomingSamlAuthnRequest", observedAt: "2026-01-01T00:00:00.000Z" }),
    authnRequestSamlLog,
  ];

  function makeHttpTransaction(
    requestId: string,
    httpTransactionId: string,
    statusCode: number,
  ): HttpMessage[] {
    const base = {
      httpTransactionId,
      tracingSessionId: "tracing-session-1",
      tabId: 1,
      url: "https://idp.example.org/saml2",
      method: "GET",
      headers: [],
      body: undefined,
    };
    return [
      { ...base, id: requestId, type: "Request", observedAt: "2026-01-01T00:00:01.000Z" },
      {
        ...base,
        id: `${requestId}-response`,
        type: "Response",
        observedAt: "2026-01-01T00:00:02.000Z",
        statusCode,
      },
    ];
  }

  it.each([400, 403, 500, 599])("fails the flow when the IdP returns %i", (statusCode) => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      samlLogs,
      makeHttpTransaction("authn-request", "tx-1", statusCode),
    );

    expect(result).toMatchObject({
      status: "failed",
      endedAt: "2026-01-01T00:00:02.000Z",
      idpHttpErrorStatusCode: statusCode,
    });
  });

  it.each([200, 302, 399, 600])(
    "keeps the flow in progress when the IdP returns %i",
    (statusCode) => {
      const result = deriveSsoFlowFromSamlLogs(
        ssoTrace,
        tracingSession,
        samlLogs,
        makeHttpTransaction("authn-request", "tx-1", statusCode),
      );

      expect(result.status).toBe("in_progress");
      expect(result.endedAt).toBeUndefined();
      expect(result.idpHttpErrorStatusCode).toBeUndefined();
    },
  );

  it("keeps the flow in progress when the response is not recorded", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      samlLogs,
      makeHttpTransaction("authn-request", "tx-1", 400).filter((m) => m.type === "Request"),
    );

    expect(result.status).toBe("in_progress");
  });

  it("does not use the error response of another HTTP transaction", () => {
    const result = deriveSsoFlowFromSamlLogs(ssoTrace, tracingSession, samlLogs, [
      ...makeHttpTransaction("authn-request", "tx-1", 302),
      ...makeHttpTransaction("other-request", "tx-2", 400),
    ]);

    expect(result.status).toBe("in_progress");
  });

  it("keeps the flow in progress when the AuthnRequest is sent again after the error", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [...samlLogs, { ...authnRequestSamlLog, id: "saml-log-2", httpMessageId: "authn-request-2" }],
      [
        ...makeHttpTransaction("authn-request", "tx-1", 401),
        ...makeHttpTransaction("authn-request-2", "tx-2", 200),
      ],
    );

    expect(result.status).toBe("in_progress");
  });

  it("keeps the flow in progress when a SAML Response follows the error", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [...samlLogs, makeSamlLog({ type: "IncomingSamlResponse" })],
      makeHttpTransaction("authn-request", "tx-1", 401),
    );

    expect(result.status).toBe("in_progress");
    expect(result.idpHttpErrorStatusCode).toBeUndefined();
  });

  it("does not mark a previously successful flow as failed when a retried AuthnRequest gets an HTTP error", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        ...samlLogs,
        makeSamlLog({ type: "IncomingSamlResponse" }),
        makeSamlLog({ type: "OutgoingSamlResponse" }),
        makeSamlLog({
          type: "AuthenticatedResourceResponse",
          observedAt: "2026-01-01T00:00:03.000Z",
        }),
        { ...authnRequestSamlLog, id: "saml-log-2", httpMessageId: "authn-request-2" },
      ],
      [
        ...makeHttpTransaction("authn-request", "tx-1", 200),
        ...makeHttpTransaction("authn-request-2", "tx-2", 400),
      ],
    );

    expect(result.status).not.toBe("failed");
    expect(result.endedAt).toBe("2026-01-01T00:00:03.000Z");
    expect(result.idpHttpErrorStatusCode).toBeUndefined();
  });

  it("keeps the failure that a SAML Response caused", () => {
    const failedSamlLogs = [
      makeSamlLog({
        type: "IncomingSamlResponse",
        observedAt: "2026-01-01T00:00:00.000Z",
        samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Responder",
      }),
      authnRequestSamlLog,
    ];

    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      failedSamlLogs,
      makeHttpTransaction("authn-request", "tx-1", 400),
    );

    expect(result).toMatchObject({ status: "failed", endedAt: "2026-01-01T00:00:00.000Z" });
    expect(result.idpHttpErrorStatusCode).toBeUndefined();
  });
});

describe("missing SAML logs", () => {
  const spInitiatedFlow: SamlLog[] = [
    makeSamlLog({ type: "UnauthenticatedResourceRequest" }),
    makeSamlLog({ type: "IncomingSamlAuthnRequest" }),
    makeSamlLog({ type: "OutgoingSamlAuthnRequest" }),
    makeSamlLog({ type: "IncomingSamlResponse", hasInResponseTo: true }),
    makeSamlLog({ type: "OutgoingSamlResponse", hasInResponseTo: true }),
    makeSamlLog({ type: "AuthenticatedResourceResponse" }),
  ];

  it("finds nothing missing in a complete SP Initiated flow", () => {
    const result = deriveSsoFlowFromSamlLogs(ssoTrace, tracingSession, spInitiatedFlow, []);

    expect(result).toMatchObject({ missingSamlLogTypes: [] });
  });

  it("finds the AuthnRequest missing when the Response has InResponseTo", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      spInitiatedFlow.slice(3),
      [],
    );

    expect(result).toMatchObject({
      missingSamlLogTypes: [
        "UnauthenticatedResourceRequest",
        "IncomingSamlAuthnRequest",
        "OutgoingSamlAuthnRequest",
      ],
    });
  });

  it("does not expect an AuthnRequest when the Response has no InResponseTo", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "IncomingSamlResponse", hasInResponseTo: false }),
        makeSamlLog({ type: "OutgoingSamlResponse", hasInResponseTo: false }),
        makeSamlLog({ type: "AuthenticatedResourceResponse" }),
      ],
      [],
    );

    expect(result).toMatchObject({ missingSamlLogTypes: [] });
  });

  it("finds the IdP's Response missing in an IdP Initiated flow", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "OutgoingSamlResponse", hasInResponseTo: false }),
        makeSamlLog({ type: "AuthenticatedResourceResponse" }),
      ],
      [],
    );

    expect(result).toMatchObject({
      missingSamlLogTypes: ["IncomingSamlResponse"],
    });
  });

  it("finds a gap before a Response is recorded", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      [
        makeSamlLog({ type: "UnauthenticatedResourceRequest" }),
        makeSamlLog({ type: "OutgoingSamlAuthnRequest" }),
      ],
      [],
    );

    expect(result).toMatchObject({ missingSamlLogTypes: ["IncomingSamlAuthnRequest"] });
  });

  it("does not count the types after the last recorded one", () => {
    const result = deriveSsoFlowFromSamlLogs(
      ssoTrace,
      tracingSession,
      spInitiatedFlow.slice(0, 3),
      [],
    );

    expect(result).toMatchObject({ missingSamlLogTypes: [] });
  });
});
