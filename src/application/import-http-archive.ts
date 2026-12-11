/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import {
  type HttpArchiveJson,
  newHttpTransactions,
  parseHttpArchiveJson,
} from "@/core/http/http-archive.ts";
import {
  type HttpMessage,
  type HttpRequest,
  type HttpTransaction,
} from "@/core/http/http-message.ts";
import { saveHttpMessage } from "@/core/http/http-message-repository.ts";
import { recordSamlLog } from "@/core/sso/saml-log-recorder.ts";
import { type SamlSignal } from "@/core/sso/saml-signal.ts";
import {
  detectSamlSignalFromHttpRequest,
  detectSamlSignalFromHttpResponse,
} from "@/core/sso/saml-signal-detector.ts";
import { newArchiveImportedEvent } from "@/core/tracing/tracing-event.ts";
import { saveTracingLifecycleEvent } from "@/core/tracing/tracing-event-repository.ts";

export async function importHttpArchive(
  httpArchiveJson: HttpArchiveJson,
): Promise<string[] | Error> {
  const archivedHttpTransactions = parseHttpArchiveJson(httpArchiveJson);
  if (archivedHttpTransactions instanceof Error) {
    return archivedHttpTransactions;
  }

  const archiveImportedEvent = newArchiveImportedEvent();
  const tracingSessionId = archiveImportedEvent.id;
  const saveError = await saveTracingLifecycleEvent(archiveImportedEvent);
  if (saveError) {
    return saveError;
  }

  const httpTransactions = newHttpTransactions(archivedHttpTransactions, tracingSessionId);
  const ssoFlowIds = new Set<string>();

  for (const httpTransaction of httpTransactions) {
    const detections = await detectSamlSignals(httpTransaction);
    if (detections.length === 0) {
      continue;
    }

    for (const httpMessage of [httpTransaction.httpRequest, httpTransaction.httpResponse]) {
      if (httpMessage === undefined) {
        continue;
      }

      const saveError = await saveHttpMessage(httpMessage);
      if (saveError) {
        return saveError;
      }
    }

    for (const { samlSignal, httpMessage, pairedHttpRequest } of detections) {
      const ssoTrace = await recordSamlLog(
        tracingSessionId,
        samlSignal,
        httpMessage,
        pairedHttpRequest,
      );
      if (ssoTrace instanceof Error) {
        return ssoTrace;
      }

      ssoFlowIds.add(ssoTrace.id);
    }
  }

  return [...ssoFlowIds];
}

type SamlSignalDetection = {
  samlSignal: SamlSignal;
  httpMessage: HttpMessage;
  pairedHttpRequest: HttpRequest | undefined;
};

async function detectSamlSignals({
  httpRequest,
  httpResponse,
}: HttpTransaction): Promise<SamlSignalDetection[]> {
  const detections: SamlSignalDetection[] = [];

  const requestSamlSignal = await detectSamlSignalFromHttpRequest(httpRequest);
  if (requestSamlSignal instanceof Error) {
    console.error("Failed to detect SAML signal from HTTP request:", requestSamlSignal);
  } else if (requestSamlSignal) {
    detections.push({
      samlSignal: requestSamlSignal,
      httpMessage: httpRequest,
      pairedHttpRequest: undefined,
    });
  }

  if (httpResponse === undefined) {
    return detections;
  }

  const responseSamlSignal = await detectSamlSignalFromHttpResponse(httpResponse, httpRequest);
  if (responseSamlSignal instanceof Error) {
    console.error("Failed to detect SAML signal from HTTP response:", responseSamlSignal);
  } else if (responseSamlSignal) {
    detections.push({
      samlSignal: responseSamlSignal,
      httpMessage: httpResponse,
      pairedHttpRequest: httpRequest,
    });
  }

  return detections;
}
