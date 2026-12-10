/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { Base64 } from "js-base64";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import {
  buildHttpMessageRecord,
  getSamlAuthnRequestXml,
  getSamlResponseXml,
  loadFlowData,
} from "./app-builders.ts";

//
// Helpers
//

function makeHttpMessage(id: string): HttpMessage {
  return {
    id,
    httpTransactionId: `tx-${id}`,
    observedAt: "2026-01-01T00:00:00Z",
    type: "Request",
    tracingSessionId: "tracing-session-1",
    tabId: 1,
    fetchRequestId: "req-1",
    url: "https://sp.example.com/",
    method: "GET",
    headers: [],
    body: "",
  };
}

function makePostRequest(id: string, body: string): HttpMessage {
  return {
    ...makeHttpMessage(id),
    method: "POST",
    headers: [{ name: "Content-Type", value: "application/x-www-form-urlencoded" }],
    body,
  };
}

function makeFormPostResponse(id: string, name: string, value: string): HttpMessage {
  return {
    ...makeHttpMessage(id),
    type: "Response",
    statusCode: 200,
    headers: [{ name: "Content-Type", value: "text/html; charset=utf-8" }],
    body: `<form method="POST" action="https://idp.example.com/sso"><input type="hidden" name="${name}" value="${value}" /></form>`,
  };
}

function makeSamlLog(id: string, type: SamlLog["type"], httpMessageId: string): SamlLog {
  return {
    id,
    ssoTraceId: "sso-trace-1",
    httpMessageId,
    observedAt: "2026-01-01T00:00:00Z",
    serverHostname: "sp.example.com",
    action: "test action",
    type,
  } as SamlLog;
}

//
// Tests
//

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("buildHttpMessageRecord", () => {
  it("maps each SAML log type to the HTTP message referenced by its log", () => {
    const msg1 = makeHttpMessage("msg-1");
    const msg2 = makeHttpMessage("msg-2");

    const result = buildHttpMessageRecord(
      [
        makeSamlLog("saml-log-1", "UnauthenticatedResourceRequest", "msg-1"),
        makeSamlLog("saml-log-2", "IncomingSamlAuthnRequest", "msg-2"),
      ],
      [msg1, msg2],
    );

    expect(result).toEqual({
      UnauthenticatedResourceRequest: msg1,
      IncomingSamlAuthnRequest: msg2,
    });
  });

  it("keeps the last log when the same SAML log type appears more than once", () => {
    const msg1 = makeHttpMessage("msg-1");
    const msg2 = makeHttpMessage("msg-2");

    const result = buildHttpMessageRecord(
      [
        makeSamlLog("saml-log-1", "IncomingSamlResponse", "msg-1"),
        makeSamlLog("saml-log-2", "IncomingSamlResponse", "msg-2"),
      ],
      [msg1, msg2],
    );

    expect(result).toEqual({ IncomingSamlResponse: msg2 });
    expect(console.info).toHaveBeenCalledOnce();
  });

  it("skips a log whose HTTP message is missing", () => {
    const msg2 = makeHttpMessage("msg-2");

    const result = buildHttpMessageRecord(
      [
        makeSamlLog("saml-log-1", "UnauthenticatedResourceRequest", "msg-1"),
        makeSamlLog("saml-log-2", "IncomingSamlAuthnRequest", "msg-2"),
      ],
      [msg2],
    );

    expect(result).toEqual({ IncomingSamlAuthnRequest: msg2 });
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it("returns an empty record when there are no logs", () => {
    expect(buildHttpMessageRecord([], [makeHttpMessage("msg-1")])).toEqual({});
  });
});

describe("getSamlAuthnRequestXml", () => {
  const xmlIn = '<samlp:AuthnRequest ID="from-incoming"/>';
  const xmlOut = '<samlp:AuthnRequest ID="from-outgoing"/>';
  const incoming = makeFormPostResponse("msg-2", "SAMLRequest", Base64.encode(xmlIn));
  const outgoing = makePostRequest(
    "msg-3",
    `SAMLRequest=${encodeURIComponent(Base64.encode(xmlOut))}`,
  );

  it("extracts from the incoming request when present", async () => {
    expect(
      await getSamlAuthnRequestXml({
        IncomingSamlAuthnRequest: incoming,
        OutgoingSamlAuthnRequest: outgoing,
      }),
    ).toBe(xmlIn);
  });

  it("falls back to the outgoing request when the incoming one is missing", async () => {
    expect(await getSamlAuthnRequestXml({ OutgoingSamlAuthnRequest: outgoing })).toBe(xmlOut);
  });

  it("returns undefined when neither is present", async () => {
    expect(
      await getSamlAuthnRequestXml({ UnauthenticatedResourceRequest: makeHttpMessage("msg-1") }),
    ).toBeUndefined();
  });
});

describe("getSamlResponseXml", () => {
  const xmlIn = '<samlp:Response ID="from-incoming"/>';
  const xmlOut = '<samlp:Response ID="from-outgoing"/>';
  const incoming = makeFormPostResponse("msg-4", "SAMLResponse", Base64.encode(xmlIn));
  const outgoing = makePostRequest(
    "msg-5",
    `SAMLResponse=${encodeURIComponent(Base64.encode(xmlOut))}`,
  );

  it("extracts from the incoming response when present", async () => {
    expect(
      await getSamlResponseXml({ IncomingSamlResponse: incoming, OutgoingSamlResponse: outgoing }),
    ).toBe(xmlIn);
  });

  it("falls back to the outgoing response when the incoming one is missing", async () => {
    expect(await getSamlResponseXml({ OutgoingSamlResponse: outgoing })).toBe(xmlOut);
  });

  it("returns undefined when neither is present", async () => {
    expect(
      await getSamlResponseXml({ AuthenticatedResourceResponse: makeHttpMessage("msg-6") }),
    ).toBeUndefined();
  });
});

describe("loadFlowData without an SSO trace ID", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function openReportPage(search: string) {
    vi.stubGlobal("window", { location: { search } });
  }

  it("builds the sample flow that the sample URL parameter selects in a development build", async () => {
    vi.stubEnv("MODE", "development");
    openReportPage("?sample=step2");

    const flowData = await loadFlowData(null);

    if (flowData instanceof Error) throw flowData;
    expect(flowData.httpMessages).toHaveLength(2);
  });

  it("builds the whole sample flow without the sample URL parameter in a development build", async () => {
    vi.stubEnv("MODE", "development");
    openReportPage("");

    const flowData = await loadFlowData(null);

    if (flowData instanceof Error) throw flowData;
    expect(flowData.httpMessages).toHaveLength(6);
  });

  it("returns an Error outside a development build", async () => {
    vi.stubEnv("MODE", "production");
    openReportPage("?sample=step2");

    expect(await loadFlowData(null)).toBeInstanceOf(Error);
  });
});
