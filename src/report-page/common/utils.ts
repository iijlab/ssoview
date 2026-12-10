/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { getSamlLogTypesByInitiator, type SsoFlowInitiator } from "@/core/sso/sso-flow.ts";
import { type HttpMessageRecord } from "@/report-page/common/types.ts";

export function toLocalDateTimeText(dateTime: string, { withOffset = false } = {}): string {
  let instant: Temporal.Instant;
  try {
    instant = Temporal.Instant.from(dateTime);
  } catch (e) {
    if (e instanceof RangeError) {
      return dateTime;
    }
    throw e;
  }
  const zoned = instant.toZonedDateTimeISO(Temporal.Now.timeZoneId());
  const text = zoned.toPlainDateTime().toString({ fractionalSecondDigits: 3 }).replace("T", " ");
  return withOffset ? `${text} ${zoned.offset}` : text;
}

export function getHttpStatusText(httpStatusCode: number): string {
  switch (httpStatusCode) {
    case 200:
      return "OK";
    case 201:
      return "Created";
    case 204:
      return "No Content";
    case 301:
      return "Moved Permanently";
    case 302:
      return "Found";
    case 303:
      return "See Other";
    case 304:
      return "Not Modified";
    case 307:
      return "Temporary Redirect";
    case 308:
      return "Permanent Redirect";
    case 400:
      return "Bad Request";
    case 401:
      return "Unauthorized";
    case 403:
      return "Forbidden";
    case 404:
      return "Not Found";
    case 405:
      return "Method Not Allowed";
    case 409:
      return "Conflict";
    case 422:
      return "Unprocessable Entity";
    case 429:
      return "Too Many Requests";
    case 500:
      return "Internal Server Error";
    case 502:
      return "Bad Gateway";
    case 503:
      return "Service Unavailable";
    case 504:
      return "Gateway Timeout";
    default:
      return "";
  }
}

export type HttpMessageSlot = {
  type: SamlLog["type"];
  sequenceNumber: number;
  httpMessage?: HttpMessage;
};

export function buildHttpMessageSlots(
  initiator: SsoFlowInitiator | undefined,
  httpMessageRecord: HttpMessageRecord,
): HttpMessageSlot[] {
  return getSamlLogTypesByInitiator(initiator).map((type, i) => ({
    type,
    sequenceNumber: i + 1,
    httpMessage: httpMessageRecord[type],
  }));
}
