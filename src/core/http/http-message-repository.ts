/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type HttpMessage, type HttpRequest, isHttpMessage } from "@/core/http/http-message.ts";
import {
  getAllSessionStorageKeys,
  getSessionStorageItems,
  removeSessionStorageItems,
  setSessionStorageItem,
} from "@/shared/chrome-storage.ts";
import { isObject } from "@/shared/type-guard.ts";

export async function saveHttpMessage(httpMessage: HttpMessage): Promise<void | Error> {
  return await setSessionStorageItem(toHttpMessageKey(httpMessage), httpMessage);
}

export async function findHttpMessagesByIds(ids: string[]): Promise<HttpMessage[] | Error> {
  if (ids.length === 0) {
    return [];
  }
  const idSet = new Set(ids);
  return await findHttpMessagesBy((k) => idSet.has(k.id));
}

export async function findHttpMessagesByHttpTransactionIds(
  tracingSessionId: string,
  httpTransactionIds: string[],
): Promise<HttpMessage[] | Error> {
  const httpTransactionIdSet = new Set(httpTransactionIds);
  return await findHttpMessagesBy(
    (k) => k.tracingSessionId === tracingSessionId && httpTransactionIdSet.has(k.httpTransactionId),
  );
}

export async function findHttpRequestByFetchRequestId(
  tracingSessionId: string,
  tabId: number,
  fetchRequestId: string,
): Promise<HttpRequest | undefined | Error> {
  const httpMessages = await findHttpMessagesBy(
    (k) =>
      k.type === "Request" &&
      k.tracingSessionId === tracingSessionId &&
      k.tabId === tabId &&
      k.fetchRequestId === fetchRequestId,
  );
  if (httpMessages instanceof Error) {
    return httpMessages;
  }

  return httpMessages.find((m): m is HttpRequest => m.type === "Request");
}

export async function deleteHttpMessages(httpMessages: HttpMessage[]): Promise<void | Error> {
  return await removeSessionStorageItems(httpMessages.map(toHttpMessageKey));
}

async function findHttpMessagesBy(
  predicate: (keyFields: HttpMessageKeyFields) => boolean,
): Promise<HttpMessage[] | Error> {
  const allKeys = await getAllSessionStorageKeys();
  if (allKeys instanceof Error) {
    return allKeys;
  }

  const keys = allKeys.filter((k) => {
    const keyFields = parseHttpMessageKey(k);
    return keyFields !== undefined && predicate(keyFields);
  });

  const items = await getSessionStorageItems(keys);
  if (items instanceof Error) {
    return items;
  }

  return Object.values(items)
    .filter((m): m is HttpMessage => {
      const valid = isHttpMessage(m);
      if (!valid) {
        console.warn("Invalid HTTP message:", m);
      }
      return valid;
    })
    .toSorted((a, b) => (a.id < b.id ? -1 : 1));
}

const httpMessageKind = "http";

type HttpMessageKeyFields = {
  id: string;
  kind: typeof httpMessageKind;
  httpTransactionId: string;
  tracingSessionId: string;
  tabId?: number;
  fetchRequestId?: string;
  type: HttpMessage["type"];
};

function isHttpMessageKeyFields(u: unknown): u is HttpMessageKeyFields {
  return (
    isObject(u) &&
    typeof u.id === "string" &&
    u.kind === httpMessageKind &&
    typeof u.httpTransactionId === "string" &&
    typeof u.tracingSessionId === "string" &&
    (!("tabId" in u) || typeof u.tabId === "number") &&
    (!("fetchRequestId" in u) || typeof u.fetchRequestId === "string") &&
    (u.type === "Request" || u.type === "Response")
  );
}

function toHttpMessageKey(httpMessage: HttpMessage): string {
  return JSON.stringify({ ...httpMessage, kind: httpMessageKind }, [
    "id",
    "kind",
    "httpTransactionId",
    "tracingSessionId",
    "tabId",
    "fetchRequestId",
    "type",
  ]);
}

function parseHttpMessageKey(key: string): HttpMessageKeyFields | undefined {
  try {
    const parsed: unknown = JSON.parse(key);
    return isHttpMessageKeyFields(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}
