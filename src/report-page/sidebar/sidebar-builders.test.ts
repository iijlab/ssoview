/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import { type HttpMessageRecord } from "@/report-page/common/types.ts";
import { buildHttpMessageDataRecord } from "./sidebar-builders.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

//
// Helpers
//

const baseFields = {
  id: "msg-1",
  httpTransactionId: "tx-1",
  observedAt: "2026-01-01T00:00:00Z",
  tracingSessionId: "tracing-session-1",
  tabId: 1,
  fetchRequestId: "req-1",
  headers: [],
  body: "",
};

function makeRequest(url: string, method = "GET"): HttpMessage {
  return {
    ...baseFields,
    type: "Request",
    url,
    method,
  } as HttpMessage;
}

function makeResponse(url: string, statusCode: number, method = "GET"): HttpMessage {
  return {
    ...baseFields,
    type: "Response",
    url,
    method,
    statusCode,
  } as unknown as HttpMessage;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

//
// Tests
//

const SP_HOST = "sp.example.com";
const IDP_HOST = "idp.example.org";

describe("buildHttpMessageDataRecord", () => {
  it("returns empty record when messages are empty", () => {
    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, {});

    expect(result).toEqual({});
  });

  it("builds data record keyed by SAML log type", () => {
    const messages: HttpMessageRecord = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com/login"),
      IncomingSamlAuthnRequest: makeResponse("https://sp.example.com/login", 302),
      OutgoingSamlAuthnRequest: makeRequest("https://idp.example.org/sso"),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(Object.keys(result)).toHaveLength(3);
    expect(result.UnauthenticatedResourceRequest).toBeDefined();
    expect(result.IncomingSamlAuthnRequest).toBeDefined();
    expect(result.OutgoingSamlAuthnRequest).toBeDefined();
  });

  it("sets from/to for request to SP", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com/login"),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.UnauthenticatedResourceRequest!.from).toBe("user");
    expect(result.UnauthenticatedResourceRequest!.to).toBe("sp");
  });

  it("sets from/to for request to IdP", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com/login"),
      IncomingSamlAuthnRequest: makeRequest("https://idp.example.org/sso"),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.IncomingSamlAuthnRequest!.from).toBe("user");
    expect(result.IncomingSamlAuthnRequest!.to).toBe("idp");
  });

  it("sets from/to for response from SP", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com/login"),
      IncomingSamlAuthnRequest: makeResponse("https://sp.example.com/login", 302),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.IncomingSamlAuthnRequest!.from).toBe("sp");
    expect(result.IncomingSamlAuthnRequest!.to).toBe("user");
  });

  it("sets from/to for response from IdP", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com/login"),
      IncomingSamlAuthnRequest: makeResponse("https://idp.example.org/sso", 200),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.IncomingSamlAuthnRequest!.from).toBe("idp");
    expect(result.IncomingSamlAuthnRequest!.to).toBe("user");
  });

  it("builds description for request as method + pathname", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com/login/callback", "POST"),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.UnauthenticatedResourceRequest!.description).toBe("POST /login/callback");
  });

  it("builds description for response as statusCode + statusText", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com/login"),
      IncomingSamlAuthnRequest: makeResponse("https://sp.example.com/login", 200),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.IncomingSamlAuthnRequest!.description).toBe("200 OK");
  });

  it("sets timestamp from observedAt in the viewer's time zone", () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com/login"),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.UnauthenticatedResourceRequest!.timestamp).toBe("2026-01-01 09:00:00.000");
  });

  it("warns and falls back to SP side for unexpected host", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://unknown.example.com/path"),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.UnauthenticatedResourceRequest!.from).toBe("user");
    expect(result.UnauthenticatedResourceRequest!.to).toBe("sp");
    expect(console.info).toHaveBeenCalled();
  });

  it("matches IdP host even when URL includes a non-standard port", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://idp.example.org:8443/sso"),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.UnauthenticatedResourceRequest!.from).toBe("user");
    expect(result.UnauthenticatedResourceRequest!.to).toBe("idp");
    expect(console.info).not.toHaveBeenCalled();
  });

  it("matches SP host even when URL includes a non-standard port", () => {
    const messages = {
      UnauthenticatedResourceRequest: makeRequest("https://sp.example.com:8443/login"),
    };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.UnauthenticatedResourceRequest!.from).toBe("user");
    expect(result.UnauthenticatedResourceRequest!.to).toBe("sp");
    expect(console.info).not.toHaveBeenCalled();
  });

  it("warns and falls back when URL cannot be parsed", () => {
    const messages = { UnauthenticatedResourceRequest: makeRequest("not a valid url") };

    const result = buildHttpMessageDataRecord(SP_HOST, IDP_HOST, messages);

    expect(result.UnauthenticatedResourceRequest).toBeDefined();
    expect(console.warn).toHaveBeenCalled();
  });
});
