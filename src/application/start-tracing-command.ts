/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { registerCommandHandler, sendCommand } from "@/shared/rpc.ts";
import { isObject } from "@/shared/type-guard.ts";

type StartTracingParams = {
  tabId: number;
};

export async function sendStartTracingCommand(tabId: number): Promise<void | Error> {
  const params: StartTracingParams = { tabId };
  const result = await sendCommand("StartTracing", params);
  if (result instanceof Error) {
    return result;
  }
}

export function registerStartTracingCommandHandler(
  onStartTracingCommand: (tabId: number) => Promise<void | Error>,
): void | Error {
  return registerCommandHandler("StartTracing", async (params: unknown): Promise<void | Error> => {
    return isStartTracingParams(params)
      ? await onStartTracingCommand(params.tabId)
      : new Error("Invalid StartTracing params");
  });
}

function isStartTracingParams(u: unknown): u is StartTracingParams {
  return isObject(u) && typeof u.tabId === "number";
}
