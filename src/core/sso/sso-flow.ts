/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type SamlLog } from "@/core/sso/saml-log.ts";
import { newLabeledDebugLogger } from "@/shared/labeled-logger.ts";

export type SsoFlow = {
  id: string;
  protocol: SsoProtocol;
  imported: boolean;
  live: boolean;
  startedAt?: string;
  endedAt?: string;
  sp?: string;
  idp?: string;
  initiator?: SsoFlowInitiator;
  status?: SsoFlowStatus;
  idpHttpErrorStatusCode?: number;
  action?: string;
  warning: SsoFlowWarning[];
  missingSamlLogTypes: SamlLog["type"][];
};

export type SsoFlowWarning =
  "Weak signature algorithm" | "Recording ended early" | "Some messages not recorded";

export type DerivedSsoFlow = Omit<SsoFlow, "warning">;

type SsoProtocol = "saml" | "oidc";

export type SsoFlowInitiator = "sp" | "idp";

type SsoFlowStatus = "in_progress" | "succeeded" | "failed";

const samlLogTypesByInitiator = {
  sp: [
    "UnauthenticatedResourceRequest",
    "IncomingSamlAuthnRequest",
    "OutgoingSamlAuthnRequest",
    "IncomingSamlResponse",
    "OutgoingSamlResponse",
    "AuthenticatedResourceResponse",
  ],
  idp: ["IncomingSamlResponse", "OutgoingSamlResponse", "AuthenticatedResourceResponse"],
} as const satisfies Record<SsoFlowInitiator, readonly SamlLog["type"][]>;

export function getSamlLogTypesByInitiator(
  initiator: SsoFlowInitiator | undefined,
): readonly SamlLog["type"][] {
  return samlLogTypesByInitiator[initiator ?? "sp"];
}

//
// Debug utilities
//

export const debugSsoFlow =
  import.meta.env.MODE === "development" ? debugSsoFlowImpl : () => Promise.resolve();

async function debugSsoFlowImpl(ssoFlow: SsoFlow) {
  const debug = await newLabeledDebugLogger([
    "FLOW",
    ssoFlow.id,
    ssoFlow.sp ?? "unknown",
    ssoFlow.idp ?? "unknown",
    ssoFlow.startedAt ?? "not started",
    ssoFlow.endedAt ?? "ongoing",
    `${ssoFlow.status}`,
  ]);
  debug(ssoFlow.action, { SsoFlow: ssoFlow });
}
