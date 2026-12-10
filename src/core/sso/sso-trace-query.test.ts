/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import {
  findHttpMessagesByHttpTransactionIds,
  findHttpMessagesByIds,
} from "@/core/http/http-message-repository.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { findSamlLogsBySsoTraceId } from "@/core/sso/saml-log-repository.ts";
import { type SsoTrace } from "@/core/sso/sso-trace.ts";
import { getHttpMessagesBySsoTrace } from "./sso-trace-query.ts";

vi.mock("@/core/http/http-message-repository.ts", () => ({
  findHttpMessagesByHttpTransactionIds: vi.fn(),
  findHttpMessagesByIds: vi.fn(),
}));

vi.mock("@/core/sso/saml-log-repository.ts", () => ({
  findSamlLogsBySsoTraceId: vi.fn(),
}));

const ssoTrace = { id: "sso-trace-1", tracingSessionId: "tracing-session-1" } as SsoTrace;

beforeEach(() => {
  vi.resetAllMocks();
});

//
// Helpers
//

function makeSamlLog(httpMessageId: string): SamlLog {
  return { httpMessageId, ssoTraceId: ssoTrace.id } as SamlLog;
}

function makeHttpMessage(id: string, type: HttpMessage["type"], httpTransactionId: string) {
  return { id, type, httpTransactionId } as HttpMessage;
}

function mockHttpStore(...httpMessages: HttpMessage[]): void {
  vi.mocked(findHttpMessagesByIds).mockImplementation(async (ids) =>
    httpMessages.filter((m) => ids.includes(m.id)),
  );
  vi.mocked(findHttpMessagesByHttpTransactionIds).mockImplementation(
    async (_tracingSessionId, httpTransactionIds) =>
      httpMessages
        .filter((m) => httpTransactionIds.includes(m.httpTransactionId))
        .toSorted((a, b) => (a.id < b.id ? -1 : 1)),
  );
}

//
// Tests
//

describe("getHttpMessagesBySsoTrace", () => {
  const request = makeHttpMessage("msg-1", "Request", "tx-1");
  const response = makeHttpMessage("msg-2", "Response", "tx-1");
  const otherRequest = makeHttpMessage("msg-3", "Request", "tx-2");

  it("returns the response when a log references the request side", async () => {
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([makeSamlLog("msg-1")]);
    mockHttpStore(request, response, otherRequest);

    const result = await getHttpMessagesBySsoTrace(ssoTrace);

    expect(findSamlLogsBySsoTraceId).toHaveBeenCalledWith("sso-trace-1");
    expect(findHttpMessagesByHttpTransactionIds).toHaveBeenCalledWith("tracing-session-1", [
      "tx-1",
    ]);
    expect(result).toEqual([request, response]);
  });

  it("returns the request when a log references the response side", async () => {
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([makeSamlLog("msg-2")]);
    mockHttpStore(request, response, otherRequest);

    expect(await getHttpMessagesBySsoTrace(ssoTrace)).toEqual([request, response]);
  });

  it("returns each message once when logs reference both sides", async () => {
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([
      makeSamlLog("msg-1"),
      makeSamlLog("msg-2"),
      makeSamlLog("msg-3"),
    ]);
    mockHttpStore(otherRequest, response, request);

    expect(await getHttpMessagesBySsoTrace(ssoTrace)).toEqual([request, response, otherRequest]);
  });

  it("returns an error when the logs cannot be found", async () => {
    const error = new Error("error");
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue(error);

    expect(await getHttpMessagesBySsoTrace(ssoTrace)).toBe(error);
    expect(findHttpMessagesByIds).not.toHaveBeenCalled();
  });

  it("returns an error when the referenced HTTP messages cannot be found", async () => {
    const error = new Error("error");
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([]);
    vi.mocked(findHttpMessagesByIds).mockResolvedValue(error);

    expect(await getHttpMessagesBySsoTrace(ssoTrace)).toBe(error);
  });

  it("returns an error when the transaction counterparts cannot be found", async () => {
    const error = new Error("error");
    vi.mocked(findSamlLogsBySsoTraceId).mockResolvedValue([makeSamlLog("msg-2")]);
    vi.mocked(findHttpMessagesByIds).mockResolvedValue([response]);
    vi.mocked(findHttpMessagesByHttpTransactionIds).mockResolvedValue(error);

    expect(await getHttpMessagesBySsoTrace(ssoTrace)).toBe(error);
  });
});
