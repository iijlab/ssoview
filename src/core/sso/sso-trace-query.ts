/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import {
  findHttpMessagesByHttpTransactionIds,
  findHttpMessagesByIds,
} from "@/core/http/http-message-repository.ts";
import { findSamlLogsBySsoTraceId } from "@/core/sso/saml-log-repository.ts";
import { type SsoTrace } from "@/core/sso/sso-trace.ts";

export async function getHttpMessagesBySsoTrace(
  ssoTrace: SsoTrace,
): Promise<HttpMessage[] | Error> {
  const samlLogs = await findSamlLogsBySsoTraceId(ssoTrace.id);
  if (samlLogs instanceof Error) {
    return samlLogs;
  }

  const referencedHttpMessages = await findHttpMessagesByIds(samlLogs.map((l) => l.httpMessageId));
  if (referencedHttpMessages instanceof Error) {
    return referencedHttpMessages;
  }

  return await findHttpMessagesByHttpTransactionIds(
    ssoTrace.tracingSessionId,
    referencedHttpMessages.map((m) => m.httpTransactionId),
  );
}
