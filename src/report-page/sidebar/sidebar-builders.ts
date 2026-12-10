/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { type HttpMessageRecord } from "@/report-page/common/types.ts";
import { getHttpStatusText, toLocalDateTimeText } from "@/report-page/common/utils.ts";

//
// SequenceDiagram
//

type Lane = "user" | "sp" | "idp";

type HttpMessageData = {
  timestamp: string;
  description: string;
  from: Lane;
  to: Lane;
  statusCode?: number;
};

type HttpMessageDataRecord = Partial<Record<SamlLog["type"], HttpMessageData>>;

export function buildHttpMessageDataRecord(
  spHost: string,
  idpHost: string,
  httpMessageRecord: HttpMessageRecord,
): HttpMessageDataRecord {
  return Object.fromEntries(
    Object.entries(httpMessageRecord).map(([type, httpMessage]) => [
      type,
      buildHttpMessageData(spHost, idpHost, httpMessage),
    ]),
  );
}

function buildHttpMessageData(
  spHost: string,
  idpHost: string,
  httpMessage: HttpMessage,
): HttpMessageData {
  const isRequest = httpMessage.type === "Request";
  const url = (() => {
    try {
      return new URL(httpMessage.url);
    } catch (err) {
      console.warn("Failed to parse url:", { error: err, url: httpMessage.url });
      return new URL("https://example.com/unknown.html");
    }
  })();
  const peer = url.hostname === idpHost ? "idp" : "sp";
  if (peer === "sp" && url.hostname !== spHost) {
    console.info("Host not matched to SP or IdP:", url.hostname);
  }

  return {
    timestamp: toLocalDateTimeText(httpMessage.observedAt),
    description: isRequest
      ? `${httpMessage.method} ${url.pathname}${url.search}`
      : `${httpMessage.statusCode} ${getHttpStatusText(httpMessage.statusCode)}`,
    from: isRequest ? "user" : peer,
    to: isRequest ? peer : "user",
    statusCode: isRequest ? undefined : httpMessage.statusCode,
  };
}
