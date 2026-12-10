/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type RefObject, useEffect, useRef, useState } from "react";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { getSamlLogTypesByInitiator, type DerivedSsoFlow } from "@/core/sso/sso-flow.ts";
import {
  type ArrowClickHandler,
  type ContentSectionId,
  type HttpMessageRecord,
  type SamlSectionId,
} from "@/report-page/common/types.ts";
import { buildHttpMessageSlots } from "@/report-page/common/utils.ts";
import { AuthPhase } from "./auth-phase.tsx";
import { HTTP_ARROW_CONTENT_HEIGHT, HttpArrow } from "./http-arrow.tsx";
import { SamlArrow } from "./saml-arrow.tsx";
import {
  buildHttpMessageDataRecord,
  buildHttpMessageTops,
  buildSamlOverlay,
  SAML_LOG_TYPE_BEFORE_AUTH_PHASE,
} from "./sidebar-builders.ts";

const ACTOR_HEIGHT = 144;
const DIAGRAM_PADDING_BOTTOM = 8;
const HTTP_ARROW_HEIGHT = 72;
const AUTH_PHASE_SPACING_HEIGHT = 160;
const OVERLAY_PADDING_INLINE = 8;
const OVERLAY_PADDING_BLOCK = 16;

type SequenceDiagramProps = {
  httpMessageRecord: HttpMessageRecord;
  ssoFlow: DerivedSsoFlow;
  activeSectionId: ContentSectionId;
  onArrowClick: ArrowClickHandler;
};

export function SequenceDiagram({
  httpMessageRecord,
  ssoFlow,
  activeSectionId,
  onArrowClick,
}: SequenceDiagramProps) {
  const spHost = ssoFlow.sp ?? "<unknown>";
  const idpHost = ssoFlow.idp ?? "<unknown>";
  const httpMessageDataRecord = buildHttpMessageDataRecord(spHost, idpHost, httpMessageRecord);
  const slotTypes = getSamlLogTypesByInitiator(ssoFlow.initiator);
  const httpMessageSlots = buildHttpMessageSlots(ssoFlow.initiator, httpMessageRecord);
  const slotIndexBeforeAuthPhase = slotTypes.indexOf(SAML_LOG_TYPE_BEFORE_AUTH_PHASE);
  const hasAuthPhase = 0 <= slotIndexBeforeAuthPhase;

  //
  // Obtain coordinates for laying out HTTP messages
  //

  const userLaneRef = useRef<HTMLDivElement>(null);
  const spLaneRef = useRef<HTMLDivElement>(null);
  const idpLaneRef = useRef<HTMLDivElement>(null);
  const [diagramLayout, setDiagramLayout] = useState({
    messageBlockWidth: 0,
    laneCenters: { user: 0, sp: 0, idp: 0 },
    httpMessageTops: slotTypes.map(() => 0),
  });

  useEffect(() => {
    const userLane = userLaneRef.current;
    const spLane = spLaneRef.current;
    const idpLane = idpLaneRef.current;
    if (!userLane || !spLane || !idpLane) {
      return;
    }

    const observer = new ResizeObserver(() => {
      const userLaneRect = userLane.getBoundingClientRect();
      const userLaneWidth = userLaneRect.right - userLaneRect.left;
      const userLaneStartX = 0;
      const spLaneRect = spLane.getBoundingClientRect();
      const spLaneWidth = spLaneRect.right - spLaneRect.left;
      const spLaneStartX = spLaneRect.left - userLaneRect.left;
      const idpLaneRect = idpLane.getBoundingClientRect();
      const idpLaneWidth = idpLaneRect.right - idpLaneRect.left;
      const idpLaneStartX = idpLaneRect.left - userLaneRect.left;

      const diagramHeight = userLaneRect.bottom - userLaneRect.top;
      const availableHeight = diagramHeight - ACTOR_HEIGHT - DIAGRAM_PADDING_BOTTOM;
      const httpMessageTops = buildHttpMessageTops({
        slotTypes,
        startY: ACTOR_HEIGHT,
        availableHeight,
        arrowHeight: HTTP_ARROW_HEIGHT,
        authPhaseHeight: AUTH_PHASE_SPACING_HEIGHT,
      });

      setDiagramLayout({
        messageBlockWidth: idpLaneRect.right - userLaneRect.left,
        laneCenters: {
          user: userLaneStartX + userLaneWidth / 2,
          sp: spLaneStartX + spLaneWidth / 2,
          idp: idpLaneStartX + idpLaneWidth / 2,
        },
        httpMessageTops,
      });
    });

    observer.observe(userLane);
    observer.observe(spLane);
    observer.observe(idpLane);
    return () => observer.disconnect();
  }, [slotTypes]);

  //
  // Obtain coordinates for laying out SAML messages
  //

  //
  // Obtain coordinates for laying out the user authentication phase
  //

  const samlContextLayerContainerRef = useRef<HTMLDivElement>(null);
  const samlRequestRef = useRef<HTMLDivElement>(null);
  const samlResponseRef = useRef<HTMLDivElement>(null);
  const [authPhaseLayout, setAuthPhaseLayout] = useState({
    top: 0,
    bottom: 0,
  });

  useEffect(() => {
    const container = samlContextLayerContainerRef.current;
    const samlRequest = samlRequestRef.current;
    const samlResponse = samlResponseRef.current;
    if (!container) {
      return;
    }

    const observer = new ResizeObserver(() => {
      const containerRect = container.getBoundingClientRect();

      const top = samlRequest
        ? samlRequest.getBoundingClientRect().bottom - containerRect.top
        : (diagramLayout.httpMessageTops[slotIndexBeforeAuthPhase] ?? 0) + HTTP_ARROW_HEIGHT;
      const bottom = samlResponse
        ? containerRect.bottom - samlResponse.getBoundingClientRect().top
        : containerRect.bottom -
          (containerRect.top + (diagramLayout.httpMessageTops[slotIndexBeforeAuthPhase + 1] ?? 0));

      setAuthPhaseLayout({ top, bottom });
    });

    observer.observe(container);
    if (samlRequest) {
      observer.observe(samlRequest);
    }
    if (samlResponse) {
      observer.observe(samlResponse);
    }
    return () => observer.disconnect();
  }, [diagramLayout.httpMessageTops, slotIndexBeforeAuthPhase]);

  const renderSamlOverlay = ({
    sectionId,
    incomingType,
    outgoingType,
    senderLane,
    receiverLane,
    ref,
  }: {
    sectionId: SamlSectionId;
    incomingType: SamlLog["type"];
    outgoingType: SamlLog["type"];
    senderLane: "sp" | "idp";
    receiverLane: "sp" | "idp";
    ref: RefObject<HTMLDivElement | null>;
  }) => {
    const samlOverlay = buildSamlOverlay({
      slotTypes,
      httpMessageTops: diagramLayout.httpMessageTops,
      httpMessageHeight: HTTP_ARROW_CONTENT_HEIGHT,
      httpMessageDataRecord,
      incomingType,
      outgoingType,
      senderLane,
      receiverLane,
    });
    return (
      samlOverlay && (
        <div
          ref={ref}
          className="absolute bg-purple-950/50 border border-purple-400 rounded-lg"
          style={{
            paddingInline: OVERLAY_PADDING_INLINE,
            paddingBlock: OVERLAY_PADDING_BLOCK,
            top: samlOverlay.top - OVERLAY_PADDING_BLOCK,
            left: -OVERLAY_PADDING_INLINE,
          }}
        >
          <div className="relative z-10">
            <SamlArrow
              ssoFlow={ssoFlow}
              sectionId={sectionId}
              samlOverlay={samlOverlay}
              containerWidth={diagramLayout.messageBlockWidth}
              startX={diagramLayout.laneCenters[samlOverlay.startLane]}
              endX={diagramLayout.laneCenters[samlOverlay.endLane]}
              turnX={diagramLayout.laneCenters["user"]}
              onClick={onArrowClick}
              isActive={activeSectionId === sectionId}
            />
          </div>
        </div>
      )
    );
  };

  return (
    <div className="relative h-full min-h-240 pointer-events-none">
      {/* Background Layer */}
      <div className="flex gap-4 h-full">
        {/* User Lane */}
        <div
          ref={userLaneRef}
          className="flex flex-1 flex-col rounded-lg border border-gray-700 bg-gray-950 min-w-0"
        >
          <div className="pt-4 text-center">
            <div className="mb-2 text-4xl">💻</div>
            <div className="text-sm wrap-anywhere px-2">User</div>
          </div>
        </div>

        {/* Service Provider Lane */}
        <div
          ref={spLaneRef}
          className="flex flex-1 flex-col rounded-lg border border-gray-700 bg-gray-950 min-w-0"
        >
          <div className="pt-4 text-center">
            <div className="mb-2 text-4xl">🌐</div>
            <div className="text-sm wrap-anywhere px-2">{breakAtDots(spHost)}</div>
          </div>
        </div>

        {/* Identity Provider Lane */}
        <div
          ref={idpLaneRef}
          className="flex flex-1 flex-col rounded-lg border border-gray-700 bg-gray-950 min-w-0"
        >
          <div className="pt-4 text-center">
            <div className="mb-2 text-4xl">🔐</div>
            <div className="text-sm wrap-anywhere px-2">{breakAtDots(idpHost)}</div>
          </div>
        </div>
      </div>

      {/* SAML Context Layer */}
      <div ref={samlContextLayerContainerRef} className="absolute inset-0">
        {renderSamlOverlay({
          sectionId: "saml-request",
          incomingType: "IncomingSamlAuthnRequest",
          outgoingType: "OutgoingSamlAuthnRequest",
          senderLane: "sp",
          receiverLane: "idp",
          ref: samlRequestRef,
        })}

        {hasAuthPhase &&
          httpMessageSlots.slice(slotIndexBeforeAuthPhase).some((slot) => slot.httpMessage) && (
            <div
              className="absolute flex items-center justify-center"
              style={{
                top: authPhaseLayout.top,
                bottom: authPhaseLayout.bottom,
                left: -OVERLAY_PADDING_INLINE,
                right: -OVERLAY_PADDING_INLINE,
              }}
            >
              <div className="w-full bg-blue-950/50 border border-blue-400 rounded-lg">
                <AuthPhase />
              </div>
            </div>
          )}

        {renderSamlOverlay({
          sectionId: "saml-response",
          incomingType: "IncomingSamlResponse",
          outgoingType: "OutgoingSamlResponse",
          senderLane: "idp",
          receiverLane: "sp",
          ref: samlResponseRef,
        })}
      </div>

      {/* HTTP Context Layer */}
      <div className="absolute inset-0">
        {httpMessageSlots.map(({ type, sequenceNumber, httpMessage }, i) => {
          const httpMessageData = httpMessageDataRecord[type];
          if (!httpMessage || !httpMessageData) {
            return null;
          }
          const { from, to, ...props } = httpMessageData;
          return (
            <div key={type} className="absolute" style={{ top: diagramLayout.httpMessageTops[i] }}>
              <HttpArrow
                sectionId={`http-${type}`}
                sequenceNumber={sequenceNumber}
                {...props}
                containerWidth={diagramLayout.messageBlockWidth}
                startX={diagramLayout.laneCenters[from]}
                endX={diagramLayout.laneCenters[to]}
                onClick={onArrowClick}
                isActive={activeSectionId === `http-${type}`}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Insert <wbr> before and after each dot so the browser prefers to break at dot boundaries.
function breakAtDots(text: string) {
  return text
    .split(".")
    .flatMap((val, i) =>
      i === 0 ? [val] : [<wbr key={`before-${i}`} />, ".", <wbr key={`after-${i}`} />, val],
    );
}
