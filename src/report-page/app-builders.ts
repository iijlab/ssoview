/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { findSamlLogsBySsoTraceId } from "@/core/sso/saml-log-repository.ts";
import {
  extractSamlpAuthnRequestXml,
  extractSamlpResponseXml,
} from "@/core/sso/saml-signal-detector.ts";
import { getHttpMessagesBySsoTrace } from "@/core/sso/sso-trace-query.ts";
import { findSsoTraceById } from "@/core/sso/sso-trace-repository.ts";
import { getTracingSession } from "@/core/tracing/tracing-session-query.ts";
import { type FlowData, type HttpMessageRecord } from "@/report-page/common/types.ts";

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

  const tracingSession = await getTracingSession(ssoTrace.tracingSessionId);
  if (tracingSession instanceof Error) {
    return tracingSession;
  } else if (tracingSession === undefined) {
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

  return { ssoTrace, tracingSession, samlLogs, httpMessages };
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
