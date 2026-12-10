/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { publishEvent, subscribeEvent } from "@/shared/pubsub.ts";
import { isObject } from "@/shared/type-guard.ts";

type SsoFlowUpdatedEventData = {
  tabId: number;
  ssoFlowId: string;
};

export async function publishSsoFlowUpdatedEvent(
  tabId: number,
  ssoFlowId: string,
): Promise<void | Error> {
  const data: SsoFlowUpdatedEventData = { tabId, ssoFlowId };
  return await publishEvent("SsoFlowUpdatedEvent", data);
}

export function subscribeSsoFlowUpdatedEvent(
  handler: (tabId: number, ssoFlowId: string) => Promise<void>,
): void | Error {
  return subscribeEvent("SsoFlowUpdatedEvent", async (data: unknown): Promise<void> => {
    if (isSsoFlowUpdatedEventData(data)) {
      await handler(data.tabId, data.ssoFlowId);
    } else {
      console.error("Invalid SsoFlowUpdatedEvent data:", data);
    }
  });
}

function isSsoFlowUpdatedEventData(u: unknown): u is SsoFlowUpdatedEventData {
  return isObject(u) && typeof u.tabId === "number" && typeof u.ssoFlowId === "string";
}
