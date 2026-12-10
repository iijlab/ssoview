/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { type DerivedSsoFlow, type SsoFlowWarning } from "@/core/sso/sso-flow.ts";
import { isTabTracingTerminated } from "@/core/tracing/tab-tracing-query.ts";
import { type TracingLifecycleEvent } from "@/core/tracing/tracing-event.ts";

export function deriveSsoFlowWarnings(
  derivedSsoFlow: DerivedSsoFlow,
  samlLogs: SamlLog[],
  httpMessages: HttpMessage[],
  tracingLifecycleEvents: TracingLifecycleEvent[],
): SsoFlowWarning[] {
  return [
    ...(isRecordingTerminated(derivedSsoFlow, samlLogs, httpMessages, tracingLifecycleEvents)
      ? (["Recording ended early"] as const)
      : []),
    ...(derivedSsoFlow.missingSamlLogTypes.length === 0
      ? []
      : (["Some messages not recorded"] as const)),
  ];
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
