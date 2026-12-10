/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { isObject } from "@/shared/type-guard.ts";

type PubSubMessage = {
  event: string;
  data: object;
};

export async function publishEvent(event: string, data: object): Promise<void | Error> {
  try {
    const message: PubSubMessage = { event, data };
    await chrome.runtime.sendMessage(message);
    return;
  } catch (err) {
    return new Error("Failed to send PubSub message", { cause: err });
  }
}

export function subscribeEvent(
  event: string,
  handler: (data: object) => Promise<unknown>,
): void | Error {
  try {
    // The listener must not be async. From Chrome 148, the promise an async listener returns is
    // the response, so it would answer every message, RPCs included, with null before the RPC
    // listener does. Returning false leaves the response to the RPC listener.
    // https://developer.chrome.com/docs/extensions/develop/concepts/messaging
    chrome.runtime.onMessage.addListener((message, _sender, _sendResponse) => {
      if (!isPubSubMessage(message) || message.event !== event) {
        return false;
      }

      (async () => {
        await handler(message.data);
      })();

      return false;
    });
  } catch (err) {
    return new Error("Failed to add listener on PubSub message", { cause: err });
  }
}

function isPubSubMessage(u: unknown): u is PubSubMessage {
  return isObject(u) && typeof u.event === "string" && isObject(u.data);
}
