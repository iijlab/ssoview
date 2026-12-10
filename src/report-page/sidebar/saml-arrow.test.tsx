// @vitest-environment happy-dom

/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildSessionDataFromFlowData } from "@/report-page/app-builders.ts";
import { buildSampleFlowData } from "@/report-page/dev/sample-flow.ts";
import { SamlArrow } from "@/report-page/sidebar/saml-arrow.tsx";
import { type RecordedSamlLegs } from "@/report-page/sidebar/sidebar-builders.ts";

afterEach(cleanup);

describe("SamlArrow", () => {
  const params = { startX: 300, startY: 64, endX: 500, endY: 164, turnX: 100 };

  async function renderShape(recordedLegs: RecordedSamlLegs) {
    const sessionData = await buildSessionDataFromFlowData(await buildSampleFlowData(null));
    if (sessionData instanceof Error) {
      throw sessionData;
    }
    const { container } = render(
      <SamlArrow
        ssoFlow={sessionData.ssoFlow}
        sectionId="saml-request"
        samlOverlay={{
          top: 0,
          startY: params.startY,
          endY: params.endY,
          startLane: "sp",
          endLane: "idp",
          recordedLegs,
        }}
        containerWidth={600}
        startX={params.startX}
        endX={params.endX}
        turnX={params.turnX}
        isActive={false}
      />,
    );
    const svg = container.querySelector("svg")!;
    return {
      path: svg.querySelector("path")!.getAttribute("d")!,
      height: Number(svg.getAttribute("height")),
    };
  }

  function getPoints(path: string) {
    const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
    return numbers.flatMap((_, i) => (i % 2 === 0 ? [{ x: numbers[i]!, y: numbers[i + 1]! }] : []));
  }

  it("draws a U-turn from startX round turnX to endX when both legs were recorded", async () => {
    const { path } = await renderShape("both");
    const xs = getPoints(path).map((p) => p.x);

    expect(path).toContain("Q");
    expect(Math.min(...xs)).toBeLessThan(params.turnX);
    expect(Math.max(...xs)).toBe(params.endX);
  });

  it("draws only the incoming leg, from startX to turnX along the line at startY", async () => {
    const { path } = await renderShape("incoming");
    const points = getPoints(path);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);

    expect(path).not.toContain("Q");
    expect(points.filter((p) => p.x === params.startX)).toHaveLength(2);
    expect(points.filter((p) => p.x === params.turnX)).toHaveLength(1);
    expect(Math.min(...xs)).toBe(params.turnX);
    expect(Math.max(...ys)).toBeLessThan((params.startY + params.endY) / 2);
  });

  it("draws only the outgoing leg, from turnX to endX along the line at endY", async () => {
    const { path } = await renderShape("outgoing");
    const points = getPoints(path);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);

    expect(path).not.toContain("Q");
    expect(points.filter((p) => p.x === params.turnX)).toHaveLength(2);
    expect(points.filter((p) => p.x === params.endX)).toHaveLength(1);
    expect(Math.max(...xs)).toBe(params.endX);
    expect((params.startY + params.endY) / 2).toBeLessThan(Math.min(...ys));
  });

  it("needs the same height whichever legs were recorded", async () => {
    const heights = [];
    for (const recordedLegs of ["both", "incoming", "outgoing"] as const) {
      heights.push((await renderShape(recordedLegs)).height);
      cleanup();
    }

    expect(new Set(heights).size).toBe(1);
  });
});
