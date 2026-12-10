/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { subscribeSsoFlowUpdatedEvent } from "@/application/sso-flow-updated-event.ts";
import { subscribeTracingTerminatedEvent } from "@/application/tracing-terminated-event.ts";

export type CaptureTerminatedReason = "target_closed" | "canceled_by_user" | "unknown";

export function subscribeSessionUpdateEvent(
  handler: (tabId: number, sessionId: string) => Promise<void>,
): void | Error {
  return subscribeSsoFlowUpdatedEvent(handler);
}

export function subscribeCaptureTerminatedEvent(
  handler: (tabId: number, reason: CaptureTerminatedReason) => Promise<void>,
): void | Error {
  return subscribeTracingTerminatedEvent((tabId) => handler(tabId, "unknown"));
}
