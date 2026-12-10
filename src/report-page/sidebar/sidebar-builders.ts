/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { getSamlLogTypesByInitiator } from "@/core/sso/sso-flow.ts";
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

export const SAML_LOG_TYPE_BEFORE_AUTH_PHASE = "OutgoingSamlAuthnRequest" satisfies SamlLog["type"];

type HttpMessageTopsParams = {
  slotTypes: readonly SamlLog["type"][];
  startY: number;
  availableHeight: number;
  arrowHeight: number;
  authPhaseHeight: number;
};

export function buildHttpMessageTops({
  slotTypes,
  startY,
  availableHeight,
  arrowHeight,
  authPhaseHeight,
}: HttpMessageTopsParams): number[] {
  const fullSpExchange = getSamlLogTypesByInitiator("sp");
  const spacesBetweenArrows = fullSpExchange.length - 1;
  const gapsBesideAuthPhase = spacesBetweenArrows - 1;
  const gap = Math.floor(
    (availableHeight - arrowHeight * fullSpExchange.length - authPhaseHeight) / gapsBesideAuthPhase,
  );

  const tops: number[] = [];
  let top = startY;
  for (const type of slotTypes) {
    tops.push(top);
    const isFollowedByAuthPhase = type === SAML_LOG_TYPE_BEFORE_AUTH_PHASE;
    top += arrowHeight + (isFollowedByAuthPhase ? authPhaseHeight : gap);
  }
  return tops;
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

export type RecordedSamlLegs = "both" | "incoming" | "outgoing";

export type SamlOverlay = {
  top: number;
  startY: number;
  endY: number;
  startLane: Lane;
  endLane: Lane;
  recordedLegs: RecordedSamlLegs;
};

type SamlOverlayParams = {
  slotTypes: readonly SamlLog["type"][];
  httpMessageTops: readonly number[];
  httpMessageHeight: number;
  httpMessageDataRecord: HttpMessageDataRecord;
  incomingType: SamlLog["type"];
  outgoingType: SamlLog["type"];
  senderLane: "sp" | "idp";
  receiverLane: "sp" | "idp";
};

export function buildSamlOverlay({
  slotTypes,
  httpMessageTops,
  httpMessageHeight,
  httpMessageDataRecord,
  incomingType,
  outgoingType,
  senderLane,
  receiverLane,
}: SamlOverlayParams): SamlOverlay | undefined {
  const incomingTop = httpMessageTops[slotTypes.indexOf(incomingType)];
  const outgoingTop = httpMessageTops[slotTypes.indexOf(outgoingType)];
  const incomingHttpMessageData = httpMessageDataRecord[incomingType];
  const outgoingHttpMessageData = httpMessageDataRecord[outgoingType];
  const isIncomingRecorded = incomingHttpMessageData !== undefined;
  const isOutgoingRecorded = outgoingHttpMessageData !== undefined;
  if (incomingTop === undefined || outgoingTop === undefined) {
    return undefined;
  }
  const recordedLegs =
    isIncomingRecorded && isOutgoingRecorded
      ? "both"
      : isIncomingRecorded
        ? "incoming"
        : isOutgoingRecorded
          ? "outgoing"
          : undefined;
  if (recordedLegs === undefined) {
    return undefined;
  }
  return {
    top: incomingTop,
    startY: httpMessageHeight,
    endY: outgoingTop - incomingTop + httpMessageHeight,
    startLane: incomingHttpMessageData?.from ?? senderLane,
    endLane: outgoingHttpMessageData?.to ?? receiverLane,
    recordedLegs,
  };
}
