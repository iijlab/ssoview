/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { Base64 } from "js-base64";
import { describe, expect, it, vi } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import { deriveSsoFlowFromSamlLogs } from "@/core/sso/saml-flow-factory.ts";
import { type SamlLog } from "@/core/sso/saml-log.ts";
import { deriveSsoFlowWarnings } from "@/core/sso/sso-flow-warning-query.ts";
import { type SsoTrace } from "@/core/sso/sso-trace.ts";
import { type TracingLifecycleEvent } from "@/core/tracing/tracing-event.ts";
import { type TracingSession } from "@/core/tracing/tracing-session.ts";

const tabId = 1;
const successStatusCode = "urn:oasis:names:tc:SAML:2.0:status:Success";

const rsaSha1 = "http://www.w3.org/2000/09/xmldsig#rsa-sha1";
const rsaSha256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const sha1 = "http://www.w3.org/2000/09/xmldsig#sha1";
const sha256 = "http://www.w3.org/2001/04/xmlenc#sha256";

function makeSignatureXml(signatureMethod: string, digestMethod: string): string {
  return `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
    <ds:SignedInfo>
      <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>
      <ds:SignatureMethod Algorithm="${signatureMethod}"/>
      <ds:Reference URI="#id-1">
        <ds:DigestMethod Algorithm="${digestMethod}"/>
        <ds:DigestValue>AAAA</ds:DigestValue>
      </ds:Reference>
    </ds:SignedInfo>
    <ds:SignatureValue>AAAA</ds:SignatureValue>
  </ds:Signature>`;
}

function makeAssertionXml(signatureXml: string): string {
  return `<saml:Assertion ID="id-1" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
    <saml:Issuer>https://idp.example.org</saml:Issuer>
    ${signatureXml}
  </saml:Assertion>`;
}

function makeSamlResponseXml(assertionXml: string): string {
  return `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="id-2" InResponseTo="id-0" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
    <saml:Issuer>https://idp.example.org</saml:Issuer>
    <samlp:Status><samlp:StatusCode Value="${successStatusCode}"/></samlp:Status>
    ${assertionXml}
  </samlp:Response>`;
}

function makeAuthnRequestXml(signatureXml: string): string {
  return `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="id-0" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
    <saml:Issuer>https://sp.example.com</saml:Issuer>
    ${signatureXml}
  </samlp:AuthnRequest>`;
}

function makeSamlLog(overrides: Partial<SamlLog>): SamlLog {
  const type = overrides.type ?? "IncomingSamlAuthnRequest";
  return {
    id: "saml-log-1",
    ssoTraceId: "sso-trace-1",
    httpMessageId: `msg-${type}`,
    observedAt: "2026-01-01T00:00:00.000Z",
    serverHostname: "sp.example.com",
    action: "test action",
    type,
    ...overrides,
  } as SamlLog;
}

const httpMessageShapes: Record<
  SamlLog["type"],
  { type: HttpMessage["type"]; samlParameterName?: "SAMLRequest" | "SAMLResponse" }
> = {
  UnauthenticatedResourceRequest: { type: "Request" },
  IncomingSamlAuthnRequest: { type: "Response", samlParameterName: "SAMLRequest" },
  OutgoingSamlAuthnRequest: { type: "Request", samlParameterName: "SAMLRequest" },
  IncomingSamlResponse: { type: "Response", samlParameterName: "SAMLResponse" },
  OutgoingSamlResponse: { type: "Request", samlParameterName: "SAMLResponse" },
  AuthenticatedResourceResponse: { type: "Response" },
};

/**
 * Make the HTTP message of a SAML log with the HTTP-POST binding.
 *
 * @param samlLog - The SAML log whose HTTP message to make
 * @param options - `xml` replaces the unsigned SAML message, `tabId` the tab of the HTTP message
 */
function makeHttpMessage(
  samlLog: SamlLog,
  options: { xml?: string; tabId?: number } = {},
): HttpMessage {
  const { type, samlParameterName: name } = httpMessageShapes[samlLog.type];
  const xml =
    options.xml ??
    (name === "SAMLRequest" ? makeAuthnRequestXml("") : makeSamlResponseXml(makeAssertionXml("")));
  const value = Base64.encode(xml);
  return {
    id: samlLog.httpMessageId,
    tabId: options.tabId ?? tabId,
    url: "https://sp.example.com/saml",
    method: "POST",
    ...(type === "Request"
      ? {
          type,
          body: name === undefined ? "" : new URLSearchParams({ [name]: value }).toString(),
        }
      : {
          type,
          statusCode: 200,
          headers: [{ name: "Content-Type", value: "text/html" }],
          body: name === undefined ? "" : `<input type="hidden" name="${name}" value="${value}"/>`,
        }),
  } as HttpMessage;
}

const ssoTrace: SsoTrace = {
  id: "sso-trace-1",
  tracingSessionId: "tracing-session-1",
  protocol: "saml",
  correlationKey: "correlation-key-1",
};

function makeTracingSession(imported: boolean): TracingSession {
  return {
    id: "tracing-session-1",
    imported,
    startedAt: "2026-01-01T00:00:00Z",
    endedAt: "2026-01-01T00:01:00Z",
    ...(imported ? { importedAt: "2026-01-01T00:02:00Z" } : {}),
  } as TracingSession;
}

function makeTracingLifecycleEvents(
  debuggingStopped: { detachedBy: "self" } | { detachedBy: "chrome"; detachReason: string },
): TracingLifecycleEvent[] {
  return [
    { id: "event-1", recordedAt: "2025-12-31T23:59:59.000Z", type: "TracingStarted" },
    { id: "event-2", recordedAt: "2025-12-31T23:59:59.000Z", type: "TabTracingStarted", tabId },
    { id: "event-3", recordedAt: "2025-12-31T23:59:59.000Z", type: "DebuggingStarted", tabId },
    {
      id: "event-4",
      recordedAt: "2026-01-01T00:00:01.000Z",
      type: "DebuggingStopped",
      tabId,
      ...debuggingStopped,
    },
  ];
}

const chromeDetachedTracingLifecycleEvents = makeTracingLifecycleEvents({
  detachedBy: "chrome",
  detachReason: "target_closed",
});

const resourceRequestSamlLog = makeSamlLog({ type: "UnauthenticatedResourceRequest" });
const authnRequestSamlLog = makeSamlLog({ type: "IncomingSamlAuthnRequest" });
const inProgressSamlLogs = [resourceRequestSamlLog, authnRequestSamlLog];

// The first SAML log comes from another tab, so only the last one decides the warning.
const inProgressHttpMessages = [
  makeHttpMessage(resourceRequestSamlLog, { tabId: tabId + 1 }),
  makeHttpMessage(authnRequestSamlLog),
];

const succeededSamlLogs = [
  makeSamlLog({ type: "UnauthenticatedResourceRequest" }),
  makeSamlLog({ type: "IncomingSamlAuthnRequest" }),
  makeSamlLog({ type: "OutgoingSamlAuthnRequest" }),
  makeSamlLog({ type: "IncomingSamlResponse", samlStatusCode: successStatusCode }),
  makeSamlLog({ type: "OutgoingSamlResponse", samlStatusCode: successStatusCode }),
  makeSamlLog({ type: "AuthenticatedResourceResponse" }),
];

const missingSamlLogs = [makeSamlLog({ type: "OutgoingSamlAuthnRequest" })];

function derive(
  samlLogs: SamlLog[],
  options: {
    imported?: boolean;
    httpMessages?: HttpMessage[];
    tracingLifecycleEvents?: TracingLifecycleEvent[];
  },
) {
  const httpMessages = options.httpMessages ?? samlLogs.map((l) => makeHttpMessage(l));
  const derivedSsoFlow = deriveSsoFlowFromSamlLogs(
    ssoTrace,
    makeTracingSession(options.imported ?? false),
    samlLogs,
    httpMessages,
  );
  return deriveSsoFlowWarnings(
    derivedSsoFlow,
    samlLogs,
    httpMessages,
    options.tracingLifecycleEvents ?? [],
  );
}

/**
 * Derive the warnings of the succeeded flow, with one SAML message replaced.
 *
 * @param type - The type of the SAML log whose SAML message to replace
 * @param xml - The SAML message
 */
function deriveSucceededWith(type: SamlLog["type"], xml: string) {
  return derive(succeededSamlLogs, {
    httpMessages: succeededSamlLogs.map((l) => makeHttpMessage(l, l.type === type ? { xml } : {})),
  });
}

describe("deriveSsoFlowWarnings", () => {
  it("returns no warning for a flow without a problem", async () => {
    expect(await derive(succeededSamlLogs, {})).toEqual([]);
  });

  it("warns that the recording ended early when Chrome detached the tab of a flow in progress", async () => {
    expect(
      await derive(inProgressSamlLogs, {
        httpMessages: inProgressHttpMessages,
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual(["Recording ended early"]);
  });

  it("does not warn when SSOView detached the tab", async () => {
    expect(
      await derive(inProgressSamlLogs, {
        httpMessages: inProgressHttpMessages,
        tracingLifecycleEvents: makeTracingLifecycleEvents({ detachedBy: "self" }),
      }),
    ).toEqual([]);
  });

  it("does not warn when the tab is still being recorded", async () => {
    expect(
      await derive(inProgressSamlLogs, {
        httpMessages: inProgressHttpMessages,
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents.slice(0, 3),
      }),
    ).toEqual([]);
  });

  it("does not warn on a flow that succeeded", async () => {
    expect(
      await derive(succeededSamlLogs, {
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual([]);
  });

  it("does not warn on an imported flow", async () => {
    expect(
      await derive(inProgressSamlLogs, {
        imported: true,
        httpMessages: inProgressHttpMessages,
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual([]);
  });

  it("does not warn when the HTTP message of the last SAML log is not given", async () => {
    expect(
      await derive(inProgressSamlLogs, {
        httpMessages: [],
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual([]);
  });

  it("does not warn when no SAML log exists", async () => {
    expect(
      await derive([], { tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents }),
    ).toEqual([]);
  });

  it("warns that some messages were not recorded when a message before the last one is missing", async () => {
    expect(await derive(missingSamlLogs, {})).toEqual(["Some messages not recorded"]);
  });

  it("puts the warning about the recording ending early first", async () => {
    expect(
      await derive(missingSamlLogs, {
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual(["Recording ended early", "Some messages not recorded"]);
  });

  it("warns only about missing messages on an imported flow", async () => {
    expect(
      await derive(missingSamlLogs, {
        imported: true,
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual(["Some messages not recorded"]);
  });
});

describe("deriveSsoFlowWarnings with signatures", () => {
  it("warns when the signature of an assertion uses SHA-1", async () => {
    const xml = makeSamlResponseXml(makeAssertionXml(makeSignatureXml(rsaSha1, sha1)));

    expect(await deriveSucceededWith("OutgoingSamlResponse", xml)).toEqual([
      "Weak signature algorithm",
    ]);
  });

  it("warns when only the digest uses SHA-1", async () => {
    const xml = makeSamlResponseXml(makeAssertionXml(makeSignatureXml(rsaSha256, sha1)));

    expect(await deriveSucceededWith("IncomingSamlResponse", xml)).toEqual([
      "Weak signature algorithm",
    ]);
  });

  it("warns when the signature of an AuthnRequest uses SHA-1", async () => {
    const xml = makeAuthnRequestXml(makeSignatureXml(rsaSha1, sha1));

    expect(await deriveSucceededWith("OutgoingSamlAuthnRequest", xml)).toEqual([
      "Weak signature algorithm",
    ]);
  });

  it("does not warn when the signature uses SHA-256", async () => {
    const xml = makeSamlResponseXml(makeAssertionXml(makeSignatureXml(rsaSha256, sha256)));

    expect(await deriveSucceededWith("OutgoingSamlResponse", xml)).toEqual([]);
  });

  it("does not warn about the digest of the key that encrypts an assertion", async () => {
    const encryptedAssertionXml = `<saml:EncryptedAssertion>
      <xenc:EncryptedData xmlns:xenc="http://www.w3.org/2001/04/xmlenc#">
        <ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
          <xenc:EncryptedKey>
            <xenc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#rsa-oaep-mgf1p">
              <ds:DigestMethod Algorithm="${sha1}"/>
            </xenc:EncryptionMethod>
          </xenc:EncryptedKey>
        </ds:KeyInfo>
      </xenc:EncryptedData>
    </saml:EncryptedAssertion>`;
    const xml = makeSamlResponseXml(
      `${makeSignatureXml(rsaSha256, sha256)}${encryptedAssertionXml}`,
    );

    expect(await deriveSucceededWith("OutgoingSamlResponse", xml)).toEqual([]);
  });

  it("does not warn when the HTTP message with the signature is not given", async () => {
    const xml = makeSamlResponseXml(makeAssertionXml(makeSignatureXml(rsaSha1, sha1)));
    const httpMessages = succeededSamlLogs.map((l) =>
      makeHttpMessage(l, l.type === "OutgoingSamlResponse" ? { xml } : {}),
    );

    expect(
      await derive(succeededSamlLogs, {
        httpMessages: httpMessages.filter((m) => m.id !== "msg-OutgoingSamlResponse"),
      }),
    ).toEqual([]);
  });

  it("warns on the console and does not warn on the flow when a SAML message cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const xml = makeSamlResponseXml(makeAssertionXml(makeSignatureXml(rsaSha1, sha1)));

    expect(await deriveSucceededWith("OutgoingSamlResponse", xml.slice(0, 2))).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      "Failed to read the signature algorithms of the SAML message:",
      expect.objectContaining({ httpMessageId: "msg-OutgoingSamlResponse" }),
    );
    warn.mockRestore();
  });

  it("warns on the console when the HTTP message has no SAML message", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const httpMessages = succeededSamlLogs.map((l) =>
      l.type === "OutgoingSamlResponse" ? { ...makeHttpMessage(l), body: "" } : makeHttpMessage(l),
    );

    expect(await derive(succeededSamlLogs, { httpMessages })).toEqual([]);
    expect(warn).toHaveBeenCalledWith("No SAML message to check its signature:", {
      httpMessageId: "msg-OutgoingSamlResponse",
    });
    warn.mockRestore();
  });

  it("puts the weak signature algorithm before the warnings about the recording", async () => {
    const samlLog = makeSamlLog({ type: "OutgoingSamlAuthnRequest" });
    const xml = makeAuthnRequestXml(makeSignatureXml(rsaSha1, sha1));

    expect(
      await derive([samlLog], {
        httpMessages: [makeHttpMessage(samlLog, { xml })],
        tracingLifecycleEvents: chromeDetachedTracingLifecycleEvents,
      }),
    ).toEqual(["Weak signature algorithm", "Recording ended early", "Some messages not recorded"]);
  });
});
