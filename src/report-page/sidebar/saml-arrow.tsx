/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type DerivedSsoFlow } from "@/core/sso/sso-flow.ts";
import { type SamlSectionId } from "@/report-page/common/types.ts";
import { type RecordedSamlLegs, type SamlOverlay } from "@/report-page/sidebar/sidebar-builders.ts";

type SamlArrowProps = {
  ssoFlow: DerivedSsoFlow;
  sectionId: SamlSectionId;
  samlOverlay: SamlOverlay;
  containerWidth: number;
  startX: number;
  endX: number;
  turnX: number;
  onClick?: (sectionId: SamlSectionId) => void;
  isActive: boolean;
};

export function SamlArrow({
  ssoFlow,
  sectionId,
  samlOverlay,
  containerWidth,
  startX,
  endX,
  turnX,
  onClick,
  isActive,
}: SamlArrowProps) {
  const { path, height: containerHeight } = buildSamlArrowShape({
    ...samlOverlay,
    startX,
    endX,
    turnX,
  });

  const arrowColorClass = isActive
    ? "fill-amber-500 stroke-amber-800"
    : sectionId === "saml-response" && ssoFlow.status === "failed"
      ? "fill-red-500 stroke-rose-800 hover:fill-rose-400"
      : "fill-purple-500 stroke-purple-800 hover:fill-purple-400";

  return (
    <div
      className="relative pointer-events-none"
      style={{ width: containerWidth, height: containerHeight }}
    >
      <svg
        width="100%"
        height={containerHeight}
        viewBox={`0 0 ${containerWidth} ${containerHeight}`}
      >
        <path
          d={path}
          className={`cursor-pointer pointer-events-auto ${arrowColorClass}`}
          strokeWidth={isActive ? 3 : 2}
          onClick={() => onClick?.(sectionId)}
        />
      </svg>

      <div className="absolute inset-0 flex items-center justify-center">
        <div className="px-4 py-1 bg-purple-600 text-white font-bold rounded-lg">
          {sectionId === "saml-request" ? "SAML AuthnRequest" : "SAML Response"}
        </div>
      </div>
    </div>
  );
}

const SAML_ARROW_LINE_WIDTH = 12;
const SAML_ARROW_ARROWHEAD_WIDTH = 24;
const SAML_ARROW_ARROWHEAD_HEIGHT = 32;
const SAML_ARROW_ARROWHEAD_OVERHANG = (SAML_ARROW_ARROWHEAD_WIDTH - SAML_ARROW_LINE_WIDTH) / 2;
const SAML_ARROW_OUTER_RADIUS = SAML_ARROW_LINE_WIDTH + 8;
const SAML_ARROW_INNER_RADIUS = SAML_ARROW_OUTER_RADIUS - SAML_ARROW_LINE_WIDTH;
const SAML_ARROW_MARGIN_LEFT = 12;
const SAML_ARROW_MARGIN_TOP = -4;

type SamlArrowShapeParams = {
  recordedLegs: RecordedSamlLegs;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  turnX: number;
};

/**
 * Build the SVG path of a SAML arrow and the height it needs.
 * The incoming leg runs from startX to turnX below the line at startY, and the outgoing leg from
 * turnX to endX below the line at endY. With both legs, they join into a U-turn left of turnX.
 */
function buildSamlArrowShape({
  recordedLegs,
  startX,
  startY,
  endX,
  endY,
  turnX,
}: SamlArrowShapeParams): { path: string; height: number } {
  const outTop = startY + SAML_ARROW_MARGIN_TOP;
  const inTop = outTop + SAML_ARROW_LINE_WIDTH;
  const inBottom = endY + SAML_ARROW_MARGIN_TOP;
  const outBottom = inBottom + SAML_ARROW_LINE_WIDTH;
  const height = outBottom + SAML_ARROW_ARROWHEAD_OVERHANG;

  if (recordedLegs === "incoming") {
    return { path: buildStraightArrowPath(startX, turnX, outTop, inTop), height };
  }
  if (recordedLegs === "outgoing") {
    return { path: buildStraightArrowPath(turnX, endX, inBottom, outBottom), height };
  }

  const outLeft = turnX - SAML_ARROW_MARGIN_LEFT - SAML_ARROW_LINE_WIDTH;
  const inLeft = turnX - SAML_ARROW_MARGIN_LEFT;
  const outR = SAML_ARROW_OUTER_RADIUS;
  const inR = SAML_ARROW_INNER_RADIUS;
  const path = `
    M ${startX} ${outTop}
    L ${outLeft + outR} ${outTop}
    Q ${outLeft} ${outTop} ${outLeft} ${outTop + outR}
    L ${outLeft} ${outBottom - outR}
    Q ${outLeft} ${outBottom} ${outLeft + outR} ${outBottom}
    ${buildArrowheadPath(endX, endX - SAML_ARROW_ARROWHEAD_HEIGHT, outBottom, inBottom)}
    L ${inLeft + inR} ${inBottom}
    Q ${inLeft} ${inBottom} ${inLeft} ${inBottom - inR}
    L ${inLeft} ${inTop + inR}
    Q ${inLeft} ${inTop} ${inLeft + inR} ${inTop}
    L ${startX} ${inTop}
    Z
  `;
  return { path, height };
}

function buildStraightArrowPath(fromX: number, toX: number, top: number, bottom: number) {
  const baseX = toX + (fromX < toX ? -SAML_ARROW_ARROWHEAD_HEIGHT : SAML_ARROW_ARROWHEAD_HEIGHT);
  return `
    M ${fromX} ${top}
    ${buildArrowheadPath(toX, baseX, top, bottom)}
    L ${fromX} ${bottom}
    Z
  `;
}

// Line segments from the line edge at fromY round the arrowhead to the line edge at toY
function buildArrowheadPath(tipX: number, baseX: number, fromY: number, toY: number) {
  const overhang = fromY < toY ? -SAML_ARROW_ARROWHEAD_OVERHANG : SAML_ARROW_ARROWHEAD_OVERHANG;
  return `
    L ${baseX} ${fromY}
    L ${baseX} ${fromY + overhang}
    L ${tipX} ${(fromY + toY) / 2}
    L ${baseX} ${toY - overhang}
    L ${baseX} ${toY}
  `;
}
