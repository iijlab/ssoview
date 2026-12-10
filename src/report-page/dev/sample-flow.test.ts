/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { deriveSsoFlowFromSamlLogs } from "@/core/sso/saml-flow-factory.ts";
import { buildSampleFlowData } from "./sample-flow.ts";

async function makeSampleFlow(sample: string) {
  const { ssoTrace, tracingSession, samlLogs } = await buildSampleFlowData(sample);
  return { samlLogs, ssoFlow: deriveSsoFlowFromSamlLogs(ssoTrace, tracingSession, samlLogs, []) };
}

describe("buildSampleFlowData", () => {
  it("builds an SP Initiated flow by default", async () => {
    const { samlLogs, ssoFlow } = await makeSampleFlow("");

    expect(samlLogs).toHaveLength(6);
    expect(ssoFlow).toMatchObject({ initiator: "sp", missingSamlLogTypes: [] });
  });

  it("builds an IdP Initiated flow of three SAML logs for idp-initiated", async () => {
    const { samlLogs, ssoFlow } = await makeSampleFlow("idp-initiated");

    expect(samlLogs.map((samlLog) => samlLog.type)).toEqual([
      "IncomingSamlResponse",
      "OutgoingSamlResponse",
      "AuthenticatedResourceResponse",
    ]);
    expect(ssoFlow).toMatchObject({
      initiator: "idp",
      status: "succeeded",
      sp: "sp.example.com",
      idp: "idp.example.org",
      missingSamlLogTypes: [],
    });
  });
});
