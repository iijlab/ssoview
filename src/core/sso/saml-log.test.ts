/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { type HttpRequest, type HttpResponse } from "@/core/http/http-message.ts";
import { isSamlLog, newSamlLog } from "./saml-log.ts";

describe("isSamlLog", () => {
  function makeSamlLogFields(): Record<string, unknown> {
    return {
      id: "saml-log-1",
      ssoTraceId: "sso-trace-1",
      httpMessageId: "msg-1",
      observedAt: "2026-01-01T00:00:00Z",
      serverHostname: "sp.example.com",
      action: "test action",
      type: "IncomingSamlAuthnRequest",
    };
  }

  function makeResponseLogFields(type: string): Record<string, unknown> {
    return {
      ...makeSamlLogFields(),
      type,
      hasInResponseTo: true,
      samlStatusCode: "urn:oasis:names:tc:SAML:2.0:status:Success",
    };
  }

  it("returns true for valid SamlLog with required fields only", () => {
    expect(isSamlLog(makeSamlLogFields())).toBe(true);
  });

  it.each(["IncomingSamlResponse", "OutgoingSamlResponse"])(
    "returns true for %s with hasInResponseTo and samlStatusCode",
    (type) => {
      expect(isSamlLog(makeResponseLogFields(type))).toBe(true);
    },
  );

  it("returns false for null", () => {
    expect(isSamlLog(null)).toBe(false);
  });

  it("returns false for undefined", () => {
    expect(isSamlLog(undefined)).toBe(false);
  });

  it("returns false when id is missing", () => {
    const msg = makeSamlLogFields();
    delete msg.id;
    expect(isSamlLog(msg)).toBe(false);
  });

  it("returns false when ssoTraceId is missing", () => {
    const msg = makeSamlLogFields();
    delete msg.ssoTraceId;
    expect(isSamlLog(msg)).toBe(false);
  });

  it("returns false when httpMessageId is not a string", () => {
    expect(isSamlLog({ ...makeSamlLogFields(), httpMessageId: 123 })).toBe(false);
  });

  it("returns false when observedAt is missing", () => {
    const msg = makeSamlLogFields();
    delete msg.observedAt;
    expect(isSamlLog(msg)).toBe(false);
  });

  it("returns false when serverHostname is not a string", () => {
    expect(isSamlLog({ ...makeSamlLogFields(), serverHostname: null })).toBe(false);
  });

  it.each(["IncomingSamlResponse", "OutgoingSamlResponse"])(
    "returns false for %s without hasInResponseTo",
    (type) => {
      const { hasInResponseTo: _, ...fields } = makeResponseLogFields(type);
      expect(isSamlLog(fields)).toBe(false);
    },
  );

  it.each(["IncomingSamlResponse", "OutgoingSamlResponse"])(
    "returns false for %s when hasInResponseTo is not a boolean",
    (type) => {
      expect(isSamlLog({ ...makeResponseLogFields(type), hasInResponseTo: "true" })).toBe(false);
    },
  );

  it.each(["IncomingSamlResponse", "OutgoingSamlResponse"])(
    "returns false for %s without samlStatusCode",
    (type) => {
      const { samlStatusCode: _, ...fields } = makeResponseLogFields(type);
      expect(isSamlLog(fields)).toBe(false);
    },
  );

  it.each(["IncomingSamlResponse", "OutgoingSamlResponse"])(
    "returns false for %s when samlStatusCode is not a string",
    (type) => {
      expect(isSamlLog({ ...makeResponseLogFields(type), samlStatusCode: 200 })).toBe(false);
    },
  );
});

describe("newSamlLog", () => {
  const DATE_HEADER_VALUE = "Thu, 01 Jan 2026 00:00:00 GMT";
  const STATUS_SUCCESS = "urn:oasis:names:tc:SAML:2.0:status:Success";

  function makeRequest(overrides: Record<string, unknown> = {}): HttpRequest {
    return {
      id: "msg-1",
      observedAt: "2026-01-01T00:00:00Z",
      type: "Request",
      fetchRequestId: "req-1",
      headers: [],
      url: "https://sp.example.com/",
      method: "GET",
      body: "",
      ...overrides,
    } as unknown as HttpRequest;
  }

  function makeResponse(overrides: Record<string, unknown> = {}): HttpResponse {
    return {
      id: "msg-1",
      observedAt: "2026-01-01T00:00:00Z",
      type: "Response",
      fetchRequestId: "req-1",
      headers: [{ name: "Date", value: DATE_HEADER_VALUE }],
      url: "https://sp.example.com/",
      method: "GET",
      statusCode: 200,
      body: "",
      ...overrides,
    } as unknown as HttpResponse;
  }

  it("creates an UnauthenticatedResourceRequest log from a request", () => {
    const request = makeRequest({ url: "https://sp.example.com/resource" });

    const result = newSamlLog(
      "sso-trace-1",
      { type: "UnauthenticatedResourceRequest", correlationKey: "correlation-key-1" },
      request,
    );

    expect(result).not.toBeInstanceOf(Error);
    expect(result).toMatchObject({
      ssoTraceId: "sso-trace-1",
      httpMessageId: "msg-1",
      observedAt: "2026-01-01T00:00:00Z",
      serverHostname: "sp.example.com",
      type: "UnauthenticatedResourceRequest",
      action: "User Agent requests a secured resource at Service Provider",
    });
  });

  it("creates an IncomingSamlAuthnRequest log from a response", () => {
    const response = makeResponse({ url: "https://sp.example.com/login" });

    const result = newSamlLog(
      "sso-trace-1",
      { type: "IncomingSamlAuthnRequest", correlationKey: "correlation-key-1" },
      response,
    );

    expect(result).not.toBeInstanceOf(Error);
    expect(result).toMatchObject({
      ssoTraceId: "sso-trace-1",
      httpMessageId: "msg-1",
      observedAt: "2026-01-01T00:00:00Z",
      serverHostname: "sp.example.com",
      type: "IncomingSamlAuthnRequest",
      action: "Service Provider issues SAML AuthnRequest",
    });
    expect((result as { id: string }).id).toEqual(expect.any(String));
  });

  it("creates an OutgoingSamlAuthnRequest log with the redirect action for a GET request", () => {
    const request = makeRequest({ url: "https://idp.example.org/sso", method: "GET" });

    const result = newSamlLog(
      "sso-trace-1",
      { type: "OutgoingSamlAuthnRequest", correlationKey: "correlation-key-1" },
      request,
    );

    expect(result).toMatchObject({
      type: "OutgoingSamlAuthnRequest",
      serverHostname: "idp.example.org",
      action: "User Agent redirects SAML AuthnRequest to Identity Provider",
    });
  });

  it("creates an OutgoingSamlAuthnRequest log with the submit action for a POST request", () => {
    const request = makeRequest({ url: "https://idp.example.org/sso", method: "POST" });

    const result = newSamlLog(
      "sso-trace-1",
      { type: "OutgoingSamlAuthnRequest", correlationKey: "correlation-key-1" },
      request,
    );

    expect(result).toMatchObject({
      action: "User Agent submits SAML AuthnRequest to Identity Provider",
    });
  });

  it("creates an IncomingSamlResponse log with hasInResponseTo and the samlStatusCode", () => {
    const response = makeResponse({ url: "https://idp.example.org/sso" });

    const result = newSamlLog(
      "sso-trace-1",
      {
        type: "IncomingSamlResponse",
        correlationKey: "correlation-key-1",
        hasInResponseTo: true,
        samlStatusCode: STATUS_SUCCESS,
      },
      response,
    );

    expect(result).toMatchObject({
      type: "IncomingSamlResponse",
      action: "Identity Provider issues SAML Response",
      hasInResponseTo: true,
      samlStatusCode: STATUS_SUCCESS,
    });
  });

  it("creates an OutgoingSamlResponse log with hasInResponseTo and the samlStatusCode", () => {
    const request = makeRequest({ url: "https://sp.example.com/acs", method: "POST" });

    const result = newSamlLog(
      "sso-trace-1",
      {
        type: "OutgoingSamlResponse",
        correlationKey: "correlation-key-1",
        hasInResponseTo: false,
        samlStatusCode: STATUS_SUCCESS,
      },
      request,
    );

    expect(result).toMatchObject({
      type: "OutgoingSamlResponse",
      action: "User Agent submits SAML Response to Service Provider",
      hasInResponseTo: false,
      samlStatusCode: STATUS_SUCCESS,
    });
  });

  it("creates an AuthenticatedResourceResponse log from a response", () => {
    const response = makeResponse({ url: "https://sp.example.com/resource" });

    const result = newSamlLog(
      "sso-trace-1",
      { type: "AuthenticatedResourceResponse", correlationKey: "correlation-key-1" },
      response,
    );

    expect(result).toMatchObject({
      type: "AuthenticatedResourceResponse",
      action: "Service Provider returns the requested resource",
    });
  });

  it("returns Error when the message URL is invalid", () => {
    const response = makeResponse({ url: "not-a-url" });

    const result = newSamlLog(
      "sso-trace-1",
      { type: "IncomingSamlAuthnRequest", correlationKey: "correlation-key-1" },
      response,
    );

    expect(result).toBeInstanceOf(Error);
  });
});
