/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { isObject } from "@/shared/type-guard.ts";

type RpcMessage = {
  method: string;
  params: object;
};

type SerializedRpcError = {
  __isRpcError: true;
  name: string;
  message: string;
  stack?: string;
  cause?: SerializedRpcError;
};

export async function sendCommand(method: string, params: object): Promise<unknown | Error> {
  try {
    const message: RpcMessage = { method, params };
    const result = await chrome.runtime.sendMessage(message);
    return isSerializedRpcError(result) ? fromSerializedRpcError(result) : result;
  } catch (err) {
    return new Error("Failed to send RPC message", { cause: err });
  }
}

export function registerCommandHandler(
  method: string,
  onCommand: (params: object) => Promise<unknown>,
): void | Error {
  try {
    // The listener must not be async. From Chrome 148, the promise an async listener returns is
    // the response, so it would answer the messages for other methods with null before their
    // listeners do. Returning true and calling sendResponse later works whether or not the
    // browser supports a returned promise as the response.
    // https://developer.chrome.com/docs/extensions/develop/concepts/messaging
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!isRpcMessage(message) || message.method !== method) {
        return false;
      }

      (async () => {
        const response = await onCommand(message.params);
        sendResponse(response instanceof Error ? toSerializedRpcError(response) : response);
      })();

      return true;
    });
  } catch (err) {
    return new Error("Failed to add listener on RPC message", { cause: err });
  }
}

function toSerializedRpcError(err: Error): SerializedRpcError {
  return {
    __isRpcError: true,
    name: err.name,
    message: err.message,
    stack: err.stack,
    cause: err.cause instanceof Error ? toSerializedRpcError(err.cause) : undefined,
  };
}

function fromSerializedRpcError(serializedErr: SerializedRpcError): Error {
  const cause =
    serializedErr.cause !== undefined ? fromSerializedRpcError(serializedErr.cause) : undefined;
  const err = new Error(serializedErr.message, { cause });
  err.name = serializedErr.name;
  if (serializedErr.stack !== undefined) {
    err.stack = serializedErr.stack;
  }
  return err;
}

function isSerializedRpcError(u: unknown): u is SerializedRpcError {
  return (
    isObject(u) &&
    u.__isRpcError === true &&
    typeof u.name === "string" &&
    typeof u.message === "string" &&
    (!("stack" in u) || typeof u.stack === "string") &&
    (!("cause" in u) || isSerializedRpcError(u.cause))
  );
}

function isRpcMessage(u: unknown): u is RpcMessage {
  return isObject(u) && typeof u.method === "string" && isObject(u.params);
}
