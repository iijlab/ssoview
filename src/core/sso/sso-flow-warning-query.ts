/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import {
  extractSamlpAuthnRequestXml,
  extractSamlpResponseXml,
} from "@/core/sso/saml-signal-detector.ts";
import { type DerivedSsoFlow, type SsoFlowWarning } from "@/core/sso/sso-flow.ts";
import { extractXmlSignatureAlgorithms } from "@/core/sso/xml-signature-algorithm-extractor.ts";
import { isTabTracingTerminated } from "@/core/tracing/tab-tracing-query.ts";
import { type TracingLifecycleEvent } from "@/core/tracing/tracing-event.ts";

const samlMessageXmlExtractors: Record<
  SamlLog["type"],
  ((httpMessage: HttpMessage) => Promise<string | undefined | Error>) | undefined
> = {
  UnauthenticatedResourceRequest: undefined,
  IncomingSamlAuthnRequest: extractSamlpAuthnRequestXml,
  OutgoingSamlAuthnRequest: extractSamlpAuthnRequestXml,
  IncomingSamlResponse: extractSamlpResponseXml,
  OutgoingSamlResponse: extractSamlpResponseXml,
  AuthenticatedResourceResponse: undefined,
};

const sha1Algorithms = new Set([
  "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
  "http://www.w3.org/2000/09/xmldsig#dsa-sha1",
  "http://www.w3.org/2000/09/xmldsig#hmac-sha1",
  "http://www.w3.org/2000/09/xmldsig#sha1",
  "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha1",
]);

/**
 * Derive the warnings of an SSO flow.
 *
 * @param derivedSsoFlow - The SSO flow derived from the SAML logs
 * @param samlLogs - The SAML logs of the SSO flow
 * @param httpMessages - The HTTP messages of the SSO flow
 * @param tracingLifecycleEvents - Every tracing lifecycle event
 * @returns The warnings, security warnings first
 */
export async function deriveSsoFlowWarnings(
  derivedSsoFlow: DerivedSsoFlow,
  samlLogs: SamlLog[],
  httpMessages: HttpMessage[],
  tracingLifecycleEvents: TracingLifecycleEvent[],
): Promise<SsoFlowWarning[]> {
  return [
    ...((await usesSha1Signature(samlLogs, httpMessages))
      ? (["Weak signature algorithm"] as const)
      : []),
    ...(isRecordingTerminated(derivedSsoFlow, samlLogs, httpMessages, tracingLifecycleEvents)
      ? (["Recording ended early"] as const)
      : []),
    ...(derivedSsoFlow.missingSamlLogTypes.length === 0
      ? []
      : (["Some messages not recorded"] as const)),
  ];
}

async function usesSha1Signature(
  samlLogs: SamlLog[],
  httpMessages: HttpMessage[],
): Promise<boolean> {
  for (const samlLog of samlLogs) {
    const extractXml = samlMessageXmlExtractors[samlLog.type];
    const httpMessage = httpMessages.find((m) => m.id === samlLog.httpMessageId);
    if (extractXml === undefined || httpMessage === undefined) {
      continue;
    }

    const xml = await extractXml(httpMessage);
    if (xml instanceof Error) {
      console.warn("Failed to extract the SAML message to check its signature:", {
        httpMessageId: httpMessage.id,
        error: xml,
      });
      continue;
    }
    if (xml === undefined) {
      console.warn("No SAML message to check its signature:", { httpMessageId: httpMessage.id });
      continue;
    }
    const algorithms = extractXmlSignatureAlgorithms(xml);
    if (algorithms instanceof Error) {
      console.warn("Failed to read the signature algorithms of the SAML message:", {
        httpMessageId: httpMessage.id,
        error: algorithms,
      });
      continue;
    }
    if (algorithms.some((a) => sha1Algorithms.has(a))) {
      return true;
    }
  }
  return false;
}

function isRecordingTerminated(
  derivedSsoFlow: DerivedSsoFlow,
  samlLogs: SamlLog[],
  httpMessages: HttpMessage[],
  tracingLifecycleEvents: TracingLifecycleEvent[],
): boolean {
  const samlLog = getSamlLogDecidingRecordingTerminated(derivedSsoFlow, samlLogs);
  if (samlLog === undefined) {
    return false;
  }

  const tabId = httpMessages.find((m) => m.id === samlLog.httpMessageId)?.tabId;
  return (
    tabId !== undefined && isTabTracingTerminated(tracingLifecycleEvents, tabId, samlLog.observedAt)
  );
}

function getSamlLogDecidingRecordingTerminated(
  derivedSsoFlow: DerivedSsoFlow,
  samlLogs: SamlLog[],
): SamlLog | undefined {
  if (derivedSsoFlow.imported || derivedSsoFlow.status !== "in_progress") {
    return undefined;
  }
  return samlLogs.at(-1);
}
