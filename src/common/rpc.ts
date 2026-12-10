/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { sendStartTracingCommand } from "@/application/start-tracing-command.ts";
import { sendStopTracingCommand } from "@/application/stop-tracing-command.ts";

export async function startMonitoring(tabId: number): Promise<void | Error> {
  return await sendStartTracingCommand(tabId);
}

export async function stopMonitoring(tabId: number): Promise<void | Error> {
  return await sendStopTracingCommand(tabId);
}
