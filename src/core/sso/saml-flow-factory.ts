/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage, type HttpResponse } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import {
  type DerivedSsoFlow,
  getSamlLogTypesByInitiator,
  type SsoFlow,
} from "@/core/sso/sso-flow.ts";
import { type SsoTrace } from "@/core/sso/sso-trace.ts";
import { type TracingSession } from "@/core/tracing/tracing-session.ts";

/**
 * Derive the SSO flow of an SSO trace.
 *
 * @param ssoTrace - The SSO trace
 * @param tracingSession - The tracing session of the SSO trace
 * @param samlLogs - The SAML logs of the SSO trace, in the order they were recorded
 * @param httpMessages - The HTTP messages of the SSO trace, with the HTTP responses paired with the SAML logs' HTTP requests
 * @returns The SSO flow, without the warnings
 */
export function deriveSsoFlowFromSamlLogs(
  ssoTrace: SsoTrace,
  tracingSession: TracingSession,
  samlLogs: SamlLog[],
  httpMessages: HttpMessage[],
): DerivedSsoFlow {
  const reducedSsoFlow = samlLogs.reduce<ReducedSsoFlow>(updateSsoFlow, {
    id: ssoTrace.id,
    protocol: "saml",
    imported: tracingSession.imported,
    live: false,
  });
  const idpErrorResponse =
    reducedSsoFlow.status === "in_progress" && !hasSucceeded(samlLogs)
      ? getIdpErrorResponseToLastSamlLog(samlLogs, httpMessages)
      : undefined;
  const ssoFlow: ReducedSsoFlow =
    idpErrorResponse === undefined
      ? reducedSsoFlow
      : {
          ...reducedSsoFlow,
          status: "failed",
          endedAt: idpErrorResponse.observedAt,
          idpHttpErrorStatusCode: idpErrorResponse.statusCode,
        };

  return {
    ...ssoFlow,
    missingSamlLogTypes: deriveSamlLogTypesMissingBeforeLastRecorded(ssoFlow.initiator, samlLogs),
  };
}

type ReducedSsoFlow = Omit<DerivedSsoFlow, "missingSamlLogTypes">;

function hasSucceeded(samlLogs: SamlLog[]): boolean {
  return samlLogs.some((samlLog) => samlLog.type === "AuthenticatedResourceResponse");
}

function getIdpErrorResponseToLastSamlLog(
  samlLogs: SamlLog[],
  httpMessages: HttpMessage[],
): HttpResponse | undefined {
  const lastSamlLog = samlLogs.at(-1);
  if (lastSamlLog?.type !== "OutgoingSamlAuthnRequest") {
    return undefined;
  }

  const httpRequest = httpMessages.find((m) => m.id === lastSamlLog.httpMessageId);
  if (httpRequest === undefined) {
    return undefined;
  }

  const httpResponse = httpMessages.find(
    (m): m is HttpResponse =>
      m.type === "Response" && m.httpTransactionId === httpRequest.httpTransactionId,
  );
  return httpResponse !== undefined &&
    400 <= httpResponse.statusCode &&
    httpResponse.statusCode <= 599
    ? httpResponse
    : undefined;
}

function deriveSamlLogTypesMissingBeforeLastRecorded(
  initiator: SsoFlow["initiator"],
  samlLogs: SamlLog[],
): SamlLog["type"][] {
  const expectedTypes = getSamlLogTypesByInitiator(initiator);
  const recordedTypes = new Set(samlLogs.map((samlLog) => samlLog.type));
  const lastRecordedIndex = expectedTypes.findLastIndex((type) => recordedTypes.has(type));
  return expectedTypes.filter((type, i) => i < lastRecordedIndex && !recordedTypes.has(type));
}

function updateSsoFlow(ssoFlow: ReducedSsoFlow, samlLog: SamlLog): ReducedSsoFlow {
  const status = (() => {
    if (ssoFlow.status === "failed") {
      return "failed";
    } else {
      switch (samlLog.type) {
        case "IncomingSamlResponse":
        case "OutgoingSamlResponse":
          if (!samlLog.samlStatusCode.endsWith(":Success")) {
            return "failed";
          }
          break;
        case "AuthenticatedResourceResponse":
          return "succeeded";
      }
      return "in_progress";
    }
  })();

  const role =
    samlLog.type === "OutgoingSamlAuthnRequest" || samlLog.type === "IncomingSamlResponse"
      ? "idp"
      : "sp";

  // Classified by InResponseTo alone. An IdP that cannot identify the AuthnRequest also omits it,
  // so such an SP Initiated SSO is classified as idp (SAML Core 3.2.2).
  const initiator =
    samlLog.type === "IncomingSamlResponse" || samlLog.type === "OutgoingSamlResponse"
      ? samlLog.hasInResponseTo
        ? "sp"
        : "idp"
      : undefined;

  return {
    ...ssoFlow,
    startedAt: ssoFlow.startedAt ?? samlLog.observedAt,
    endedAt: ssoFlow.endedAt ?? (status !== "in_progress" ? samlLog.observedAt : undefined),
    sp: ssoFlow.sp ?? (role === "sp" ? samlLog.serverHostname : undefined),
    idp: ssoFlow.idp ?? (role === "idp" ? samlLog.serverHostname : undefined),
    initiator: ssoFlow.initiator ?? initiator,
    status,
    action: samlLog.action,
  };
}
