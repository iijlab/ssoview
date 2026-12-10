/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { Base64 } from "js-base64";
import { type HttpMessage, type HttpRequest } from "@/core/http/http-message.ts";
import { type SamlLog, newSamlLog } from "@/core/sso/saml-log.ts";
import { type SamlSignal } from "@/core/sso/saml-signal.ts";
import {
  detectSamlSignalFromHttpRequest,
  detectSamlSignalFromHttpResponse,
} from "@/core/sso/saml-signal-detector.ts";
import { type SsoTrace } from "@/core/sso/sso-trace.ts";
import { type TracingLifecycleEvent } from "@/core/tracing/tracing-event.ts";
import { type TracingSession } from "@/core/tracing/tracing-session.ts";
import { type FlowData } from "@/report-page/common/types.ts";
import sampleAuthnRequestXmlRaw from "./authn-request.xml?raw";
import samlFailureResponseXmlRaw from "./response-failure.xml?raw";
import samlSuccessResponseXmlRaw from "./response-success.xml?raw";
import samlUnknownResponseXmlRaw from "./response-unknown.xml?raw";

//
// Sample SAML XML
//

const sampleAuthnRequestXml = sampleAuthnRequestXmlRaw.trim();
const samlSuccessResponseXml = samlSuccessResponseXmlRaw.trim();
const samlFailureResponseXml = samlFailureResponseXmlRaw.trim();
const samlUnknownResponseXml = samlUnknownResponseXmlRaw.trim();
const samlWeakSignatureResponseXml = samlSuccessResponseXml
  .replace(
    "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
  )
  .replace("http://www.w3.org/2001/04/xmlenc#sha256", "http://www.w3.org/2000/09/xmldsig#sha1");
// An IdP Initiated Response answers no AuthnRequest, so it has no InResponseTo
const samlIdpInitiatedResponseXml = samlSuccessResponseXml.replaceAll(
  /\s+InResponseTo="[^"]*"/g,
  "",
);

const sampleSsoTraceId = "sso-trace-sample";
const sampleTracingSessionId = "tracing-session-sample";

/**
 * Build a sample SSO flow with the production SAML detection.
 *
 * @param sample - The `sample` URL parameter of the report page, such as `failure`, `missing-3,4`, or `recording-ended-early`
 * @param samlResponseXml - A SAML Response to send instead of the one the sample chooses
 * @param samlAuthnRequestXml - An AuthnRequest to send instead of the sample one
 */
export async function buildSampleFlowData(
  sample: string | null,
  samlResponseXml?: string,
  samlAuthnRequestXml?: string,
): Promise<FlowData> {
  const allHttpMessages = await buildSampleHttpMessages(
    sample,
    samlResponseXml,
    samlAuthnRequestXml,
  );
  const { samlLogs: allSamlLogs, correlationKey } = await buildSampleSamlLogs(allHttpMessages);

  const httpMessages = selectSampleHttpMessages(sample, allHttpMessages);
  const httpMessageIds = new Set(httpMessages.map((m) => m.id));
  const samlLogs = allSamlLogs.filter((l) => httpMessageIds.has(l.httpMessageId));

  const ssoTrace: SsoTrace = {
    id: sampleSsoTraceId,
    tracingSessionId: sampleTracingSessionId,
    protocol: "saml",
    correlationKey,
  };

  const tracingSession: TracingSession = {
    id: sampleTracingSessionId,
    imported: false,
    startedAt: "2004-12-05T09:21:57.000Z",
    endedAt: "2004-12-05T09:22:06.000Z",
  };

  return {
    ssoTrace,
    tracingSession,
    samlLogs,
    httpMessages,
    tracingLifecycleEvents: buildSampleTracingLifecycleEvents(sample, httpMessages),
  };
}

async function buildSampleHttpMessages(
  sample: string | null,
  samlResponseXmlOverride: string | undefined,
  samlAuthnRequestXmlOverride: string | undefined,
): Promise<HttpMessage[]> {
  const samlResponseXml =
    samlResponseXmlOverride ??
    (sample === "failure"
      ? samlFailureResponseXml
      : sample === "unknown"
        ? samlUnknownResponseXml
        : sample === "idp-initiated"
          ? samlIdpInitiatedResponseXml
          : sample === "weak-signature"
            ? samlWeakSignatureResponseXml
            : samlSuccessResponseXml);
  const encodedAuthnRequest = await deflateAndBase64Encode(
    samlAuthnRequestXmlOverride ?? sampleAuthnRequestXml,
  );
  const encodedSamlResponse = base64Encode(samlResponseXml);

  const idpSsoUrl = `https://idp.example.org/SAML2/SSO/Redirect?SAMLRequest=${encodeURIComponent(encodedAuthnRequest)}`;

  // Step 1: User -> SP
  const httpRequest1 = {
    id: "msg-001",
    httpTransactionId: "tx-001",
    type: "Request" as const,
    observedAt: "2004-12-05T09:21:58.000Z",
    tracingSessionId: sampleTracingSessionId,
    tabId: 1,
    fetchRequestId: "req-001",
    url: "https://sp.example.com/SAML2/resource",
    method: "GET",
    headers: [{ name: "Host", value: "sp.example.com" }],
    body: "",
  } satisfies HttpMessage;

  // Step 2: SP -> User
  const httpResponse2 = {
    id: "msg-002",
    httpTransactionId: "tx-001",
    type: "Response" as const,
    observedAt: "2004-12-05T09:21:59.000Z",
    tracingSessionId: sampleTracingSessionId,
    tabId: 1,
    fetchRequestId: "req-001",
    url: "https://sp.example.com/SAML2/resource",
    method: "GET",
    statusCode: 302,
    headers: [
      { name: "Content-Type", value: "text/html; charset=utf-8" },
      { name: "Date", value: "Sun, 05 Dec 2004 09:21:59 GMT" },
      { name: "Location", value: idpSsoUrl },
    ],
    body: undefined,
  } satisfies HttpMessage;

  // Step 3: User -> IdP
  const httpRequest3 = {
    id: "msg-003",
    httpTransactionId: "tx-002",
    type: "Request" as const,
    observedAt: "2004-12-05T09:21:59.200Z",
    tracingSessionId: sampleTracingSessionId,
    tabId: 1,
    fetchRequestId: "req-002",
    url: idpSsoUrl,
    method: "GET",
    headers: [{ name: "Host", value: "idp.example.org" }],
    body: "",
  } satisfies HttpMessage;

  // Step 4: IdP -> User
  const httpResponse4 = {
    id: "msg-004",
    httpTransactionId: "tx-002",
    type: "Response" as const,
    observedAt: "2004-12-05T09:22:05.000Z",
    tracingSessionId: sampleTracingSessionId,
    tabId: 1,
    fetchRequestId: "req-002",
    url: idpSsoUrl,
    method: "GET",
    statusCode: 200,
    headers: [
      { name: "Content-Type", value: "text/html; charset=utf-8" },
      { name: "Date", value: "Sun, 05 Dec 2004 09:22:05 GMT" },
    ],
    body: `<!DOCTYPE html>
<html>
  <head><title>SAML Response</title></head>
  <body>
    <form method="POST" action="https://sp.example.com/SAML2/SSO/POST">
      <input type="hidden" name="SAMLResponse" value="${encodedSamlResponse}" />
      <input type="hidden" name="RelayState" value="ss:mem:6f7a8e9b3c4d5e6f" />
      <noscript><button type="submit">Continue</button></noscript>
    </form>
    <script>document.forms[0].submit();</script>
  </body>
</html>`,
  } satisfies HttpMessage;

  // Step 5: User -> SP
  const httpRequest5 = {
    id: "msg-005",
    httpTransactionId: "tx-003",
    type: "Request" as const,
    observedAt: "2004-12-05T09:22:05.100Z",
    tracingSessionId: sampleTracingSessionId,
    tabId: 1,
    fetchRequestId: "req-003",
    url: "https://sp.example.com/SAML2/SSO/POST",
    method: "POST",
    headers: [
      { name: "Host", value: "sp.example.com" },
      { name: "Content-Type", value: "application/x-www-form-urlencoded" },
    ],
    body: `SAMLResponse=${encodeURIComponent(encodedSamlResponse)}&RelayState=${encodeURIComponent("ss:mem:6f7a8e9b3c4d5e6f")}`,
  } satisfies HttpMessage;

  // Step 6:  SP -> User
  const isSuccess = sample !== "failure" && sample !== "unknown";
  const httpResponse6 = {
    id: "msg-006",
    httpTransactionId: "tx-003",
    type: "Response" as const,
    observedAt: "2004-12-05T09:22:05.500Z",
    tracingSessionId: sampleTracingSessionId,
    tabId: 1,
    fetchRequestId: "req-003",
    url: "https://sp.example.com/SAML2/SSO/POST",
    method: "POST",
    statusCode: isSuccess ? 200 : 403,
    headers: [
      { name: "Content-Type", value: "text/html; charset=utf-8" },
      { name: "Date", value: "Sun, 05 Dec 2004 09:22:05 GMT" },
    ],
    body: isSuccess
      ? `<!DOCTYPE html>
<html>
  <head><title>My page</title></head>
  <body><p>Login successful</p></body>
</html>`
      : `<!DOCTYPE html>
<html>
  <head><title>Error</title></head>
  <body><p>Authentication failed</p></body>
</html>`,
  } satisfies HttpMessage;

  if (sample === "idp-initiated") {
    const idpPortalUrl = "https://idp.example.org/portal/launch?app=sp";
    return [
      { ...httpRequest3, url: idpPortalUrl },
      { ...httpResponse4, url: idpPortalUrl },
      httpRequest5,
      httpResponse6,
    ];
  }

  return [httpRequest1, httpResponse2, httpRequest3, httpResponse4, httpRequest5, httpResponse6];
}

function selectSampleHttpMessages(
  sample: string | null,
  allHttpMessages: HttpMessage[],
): HttpMessage[] {
  const stepMatch = sample?.match(/^step([2-6])$/);
  if (stepMatch) {
    return allHttpMessages.slice(0, Number(stepMatch[1]));
  }

  if (sample === "recording-ended-early") {
    return allHttpMessages.slice(0, 3);
  }

  // Remove specific steps to simulate missing data (e.g., ?sample=missing-3,4)
  const missingMatch = sample?.match(/^missing-([\d,]+)$/);
  if (missingMatch) {
    const missingSteps = new Set(missingMatch[1]!.split(",").map(Number));
    return allHttpMessages.filter((_, i) => !missingSteps.has(i + 1));
  }

  return allHttpMessages;
}

function buildSampleTracingLifecycleEvents(
  sample: string | null,
  httpMessages: HttpMessage[],
): TracingLifecycleEvent[] {
  const lastHttpMessage = httpMessages.at(-1);
  const tabId = lastHttpMessage?.tabId;
  if (sample !== "recording-ended-early" || lastHttpMessage === undefined || tabId === undefined) {
    return [];
  }

  return [
    { id: "event-001", recordedAt: "2004-12-05T09:21:57.000Z", type: "TracingStarted" },
    {
      id: "event-002",
      recordedAt: "2004-12-05T09:21:57.000Z",
      type: "TabTracingStarted",
      tabId,
    },
    {
      id: "event-003",
      recordedAt: "2004-12-05T09:21:57.000Z",
      type: "DebuggingStarted",
      tabId,
    },
    {
      id: "event-004",
      recordedAt: lastHttpMessage.observedAt,
      type: "DebuggingStopped",
      tabId,
      detachedBy: "chrome",
      detachReason: "target_closed",
    },
  ];
}

async function buildSampleSamlLogs(
  httpMessages: HttpMessage[],
): Promise<{ samlLogs: SamlLog[]; correlationKey: string }> {
  const samlSignals = await detectSampleSamlSignals(httpMessages);
  const correlationKey = samlSignals[0]?.samlSignal.correlationKey ?? "";

  const samlLogs: SamlLog[] = [];
  for (const { samlSignal, httpMessage, pairedHttpRequest } of samlSignals) {
    if (samlSignal.type === "IncomingSamlAuthnRequest" && pairedHttpRequest !== undefined) {
      pushSamlLog(
        samlLogs,
        {
          type: "UnauthenticatedResourceRequest",
          correlationKey: samlSignal.correlationKey,
        },
        pairedHttpRequest,
      );
    }
    pushSamlLog(samlLogs, samlSignal, httpMessage);
  }

  return { samlLogs, correlationKey };
}

type SampleSamlSignal = {
  samlSignal: SamlSignal;
  httpMessage: HttpMessage;
  pairedHttpRequest?: HttpRequest;
};

async function detectSampleSamlSignals(httpMessages: HttpMessage[]): Promise<SampleSamlSignal[]> {
  const samlSignals: SampleSamlSignal[] = [];

  for (const httpMessage of httpMessages) {
    const pairedHttpRequest =
      httpMessage.type === "Response"
        ? getPairedHttpRequest(httpMessage.httpTransactionId, httpMessages)
        : undefined;

    const samlSignal = await detectSamlSignal(httpMessage, pairedHttpRequest);
    if (samlSignal instanceof Error) {
      console.error("Failed to detect SAML signal from sample message:", samlSignal);
      continue;
    } else if (!samlSignal) {
      continue;
    }

    samlSignals.push({ samlSignal, httpMessage, pairedHttpRequest });
  }

  return samlSignals;
}

async function detectSamlSignal(
  httpMessage: HttpMessage,
  pairedHttpRequest: HttpRequest | undefined,
): Promise<SamlSignal | undefined | Error> {
  if (httpMessage.type === "Request") {
    return detectSamlSignalFromHttpRequest(httpMessage);
  } else if (pairedHttpRequest === undefined) {
    return new Error(`No paired HTTP request for HTTP response: ${httpMessage.id}`);
  } else {
    return detectSamlSignalFromHttpResponse(httpMessage, pairedHttpRequest);
  }
}

function getPairedHttpRequest(
  httpTransactionId: string,
  httpMessages: HttpMessage[],
): HttpRequest | undefined {
  return httpMessages.find(
    (m): m is HttpRequest => m.type === "Request" && m.httpTransactionId === httpTransactionId,
  );
}

function pushSamlLog(samlLogs: SamlLog[], samlSignal: SamlSignal, httpMessage: HttpMessage): void {
  const samlLog = newSamlLog(sampleSsoTraceId, samlSignal, httpMessage);
  if (samlLog instanceof Error) {
    console.error("Failed to build SAML log from sample message:", samlLog);
    return;
  }
  samlLogs.push(samlLog);
}

//
// Helpers
//

async function deflateAndBase64Encode(xml: string): Promise<string> {
  const stream = new Blob([xml]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const compressed = await new Response(stream).arrayBuffer();
  return Base64.fromUint8Array(new Uint8Array(compressed));
}

function base64Encode(xml: string): string {
  return Base64.encode(xml);
}
