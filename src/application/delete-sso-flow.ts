/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import { deleteHttpMessages } from "@/core/http/http-message-repository.ts";
import {
  deleteSamlLogsBySsoTraceId,
  findSamlLogsBySsoTraceIds,
} from "@/core/sso/saml-log-repository.ts";
import { getHttpMessagesBySsoTrace } from "@/core/sso/sso-trace-query.ts";
import {
  deleteSsoTrace,
  findAllSsoTraces,
  findSsoTraceById,
} from "@/core/sso/sso-trace-repository.ts";

/**
 * Delete all data for a specific SSO flow.
 *
 * @param ssoTraceId - The SSO trace ID to delete
 * @returns void on success, or an Error
 */
export async function deleteSsoFlow(ssoTraceId: string): Promise<void | Error> {
  const ssoTrace = await findSsoTraceById(ssoTraceId);
  if (ssoTrace instanceof Error) {
    return ssoTrace;
  } else if (ssoTrace === undefined) {
    console.warn("No SSO trace to delete:", { ssoTraceId });
    return;
  }

  const httpMessages = await getHttpMessagesBySsoTrace(ssoTrace);
  if (httpMessages instanceof Error) {
    return httpMessages;
  }

  const samlLogDeleteError = await deleteSamlLogsBySsoTraceId(ssoTrace.id);
  if (samlLogDeleteError) {
    return samlLogDeleteError;
  }

  const ssoTraceDeleteError = await deleteSsoTrace(ssoTrace);
  if (ssoTraceDeleteError) {
    return ssoTraceDeleteError;
  }

  await deleteHttpMessagesNoLongerReferenced(ssoTrace.tracingSessionId, httpMessages);
}

async function deleteHttpMessagesNoLongerReferenced(
  tracingSessionId: string,
  httpMessages: HttpMessage[],
): Promise<void> {
  const ssoTraces = await findAllSsoTraces();
  if (ssoTraces instanceof Error) {
    console.warn("Failed to find the SSO traces referring to HTTP messages:", ssoTraces);
    return;
  }

  const samlLogs = await findSamlLogsBySsoTraceIds(
    ssoTraces.filter((t) => t.tracingSessionId === tracingSessionId).map((t) => t.id),
  );
  if (samlLogs instanceof Error) {
    console.warn("Failed to find the SAML logs referring to HTTP messages:", samlLogs);
    return;
  }

  const referencedHttpMessageIds = new Set(samlLogs.map((l) => l.httpMessageId));
  const referencedHttpTransactionIds = new Set(
    httpMessages.filter((m) => referencedHttpMessageIds.has(m.id)).map((m) => m.httpTransactionId),
  );
  const deleteError = await deleteHttpMessages(
    httpMessages.filter((m) => !referencedHttpTransactionIds.has(m.httpTransactionId)),
  );
  if (deleteError) {
    console.warn("Failed to delete HTTP messages:", deleteError);
  }
}
