/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { registerCommandHandler, sendCommand } from "@/shared/rpc.ts";
import { isObject } from "@/shared/type-guard.ts";

type StopTracingParams = {
  tabId: number;
};

export async function sendStopTracingCommand(tabId: number): Promise<void | Error> {
  const params: StopTracingParams = { tabId };
  const result = await sendCommand("StopTracing", params);
  if (result instanceof Error) {
    return result;
  }
}

export function registerStopTracingCommandHandler(
  onStopTracingCommand: (tabId: number) => Promise<void | Error>,
): void | Error {
  return registerCommandHandler("StopTracing", async (params: unknown): Promise<void | Error> => {
    return isStopTracingParams(params)
      ? await onStopTracingCommand(params.tabId)
      : new Error("Invalid StopTracing params");
  });
}

function isStopTracingParams(u: unknown): u is StopTracingParams {
  return isObject(u) && typeof u.tabId === "number";
}
