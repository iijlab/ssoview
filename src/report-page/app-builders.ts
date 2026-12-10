/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import { deriveSsoFlowFromSamlLogs } from "@/core/sso/saml-flow-factory.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { findSamlLogsBySsoTraceId } from "@/core/sso/saml-log-repository.ts";
import {
  extractSamlpAuthnRequestXml,
  extractSamlpResponseXml,
} from "@/core/sso/saml-signal-detector.ts";
import { deriveSsoFlowWarnings } from "@/core/sso/sso-flow-warning-query.ts";
import { getHttpMessagesBySsoTrace } from "@/core/sso/sso-trace-query.ts";
import { findSsoTraceById } from "@/core/sso/sso-trace-repository.ts";
import { findAllTracingLifecycleEvents } from "@/core/tracing/tracing-event-repository.ts";
import { deriveTracingSessions } from "@/core/tracing/tracing-session-query.ts";
import {
  type FlowData,
  type HttpMessageRecord,
  type SessionData,
} from "@/report-page/common/types.ts";

/**
 * Read the records of an SSO trace and assemble what the report page shows.
 *
 * @param ssoTraceId - The `sessionId` URL parameter of the report page
 * @returns The data for the report page, or an Error
 */
export async function getSessionData(ssoTraceId: string | null): Promise<SessionData | Error> {
  const flowData = await loadFlowData(ssoTraceId);
  if (flowData instanceof Error) {
    return new Error("Failed to load flow data", { cause: flowData });
  }
  return buildSessionDataFromFlowData(flowData);
}

/**
 * Assemble what the report page shows from the records of an SSO trace.
 *
 * @param flowData - The records that `loadFlowData` reads
 * @returns The data for the report page, or an Error
 */
export async function buildSessionDataFromFlowData(
  flowData: FlowData,
): Promise<SessionData | Error> {
  const { ssoTrace, tracingSession, samlLogs, httpMessages, tracingLifecycleEvents } = flowData;

  const httpMessageRecord = buildHttpMessageRecord(samlLogs, httpMessages);
  if (Object.keys(httpMessageRecord).length === 0) {
    return new Error("No HTTP messages for the SAML logs");
  }

  const derivedSsoFlow = deriveSsoFlowFromSamlLogs(
    ssoTrace,
    tracingSession,
    samlLogs,
    httpMessages,
  );
  const ssoFlow = {
    ...derivedSsoFlow,
    warning: await deriveSsoFlowWarnings(
      derivedSsoFlow,
      samlLogs,
      httpMessages,
      tracingLifecycleEvents,
    ),
  };
  const authnRequestXml = await getSamlAuthnRequestXml(httpMessageRecord);
  const responseXml = await getSamlResponseXml(httpMessageRecord);

  return { httpMessageRecord, ssoFlow, authnRequestXml, responseXml };
}

export async function loadFlowData(ssoTraceId: string | null): Promise<FlowData | Error> {
  if (ssoTraceId === null) {
    // In development mode, fall back to sample data
    if (import.meta.env.MODE === "development") {
      const { buildSampleFlowData } = await import("@/report-page/dev/sample-flow.ts");
      const sample = new URLSearchParams(window.location.search).get("sample");
      return buildSampleFlowData(sample);
    } else {
      return new Error("Invalid URL params");
    }
  }

  const ssoTrace = await findSsoTraceById(ssoTraceId);
  if (ssoTrace instanceof Error) {
    return ssoTrace;
  } else if (ssoTrace === undefined) {
    return new Error("SSO trace not found");
  }

  const tracingLifecycleEvents = await findAllTracingLifecycleEvents();
  if (tracingLifecycleEvents instanceof Error) {
    return tracingLifecycleEvents;
  }

  const tracingSession = deriveTracingSessions(tracingLifecycleEvents).find(
    (s) => s.id === ssoTrace.tracingSessionId,
  );
  if (tracingSession === undefined) {
    return new Error("Tracing session not found");
  }

  const samlLogs = await findSamlLogsBySsoTraceId(ssoTrace.id);
  if (samlLogs instanceof Error) {
    return samlLogs;
  }

  const httpMessages = await getHttpMessagesBySsoTrace(ssoTrace);
  if (httpMessages instanceof Error) {
    return httpMessages;
  }

  return { ssoTrace, tracingSession, samlLogs, httpMessages, tracingLifecycleEvents };
}

export function buildHttpMessageRecord(
  samlLogs: SamlLog[],
  httpMessages: HttpMessage[],
): HttpMessageRecord {
  const httpMessageRecord: HttpMessageRecord = {};

  for (const samlLog of samlLogs) {
    if (samlLog.type in httpMessageRecord) {
      console.info("Duplicate SAML log type, keeping the last one:", {
        type: samlLog.type,
        traceId: samlLog.id,
      });
    }

    const httpMessage = httpMessages.find((m) => m.id === samlLog.httpMessageId);
    if (httpMessage === undefined) {
      console.warn("No HTTP message for the SAML log:", {
        type: samlLog.type,
        httpMessageId: samlLog.httpMessageId,
      });
      continue;
    }

    httpMessageRecord[samlLog.type] = httpMessage;
  }

  return httpMessageRecord;
}

export async function getSamlAuthnRequestXml(
  httpMessageRecord: HttpMessageRecord,
): Promise<string | undefined> {
  const httpMessage =
    httpMessageRecord.IncomingSamlAuthnRequest ?? httpMessageRecord.OutgoingSamlAuthnRequest;
  if (httpMessage === undefined) {
    return undefined;
  }

  const authnRequestXml = await extractSamlpAuthnRequestXml(httpMessage);
  if (authnRequestXml instanceof Error) {
    console.warn("Failed to extract SAML AuthnRequest XML:", authnRequestXml);
    return undefined;
  }

  return authnRequestXml;
}

export async function getSamlResponseXml(
  httpMessageRecord: HttpMessageRecord,
): Promise<string | undefined> {
  const httpMessage =
    httpMessageRecord.IncomingSamlResponse ?? httpMessageRecord.OutgoingSamlResponse;
  if (httpMessage === undefined) {
    return undefined;
  }

  const responseXml = await extractSamlpResponseXml(httpMessage);
  if (responseXml instanceof Error) {
    console.warn("Failed to extract SAML Response XML:", responseXml);
    return undefined;
  }

  return responseXml;
}
