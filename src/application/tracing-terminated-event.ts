/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { publishEvent, subscribeEvent } from "@/shared/pubsub.ts";
import { isObject } from "@/shared/type-guard.ts";

type TracingTerminatedEventData = {
  tabId: number;
};

export async function publishTracingTerminatedEvent(tabId: number): Promise<void | Error> {
  const data: TracingTerminatedEventData = { tabId };
  return await publishEvent("TracingTerminatedEvent", data);
}

export function subscribeTracingTerminatedEvent(
  handler: (tabId: number) => Promise<void>,
): void | Error {
  return subscribeEvent("TracingTerminatedEvent", async (data: unknown): Promise<void> => {
    if (isTracingTerminatedEventData(data)) {
      await handler(data.tabId);
    } else {
      console.error("Invalid TracingTerminatedEvent data:", data);
    }
  });
}

function isTracingTerminatedEventData(u: unknown): u is TracingTerminatedEventData {
  return isObject(u) && typeof u.tabId === "number";
}
