/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { type HttpMessage } from "@/core/http/http-message.ts";
import {
  type DsSignature,
  parseSamlpAuthnRequestXml,
  parseSamlpResponseXml,
} from "@/core/sso/saml-xml-parser.ts";
import { type DerivedSsoFlow, type SsoFlowInitiator } from "@/core/sso/sso-flow.ts";
import { getHttpStatusText, toLocalDateTimeText } from "@/report-page/common/utils.ts";

//
// SessionOverview
//

type SessionData = {
  sessionStartTime: string;
  sessionEndTime: string;
  serviceProvider: string;
  identityProvider: string;
  flowType: string;
  samlVersion: string;
  samlProfile: string;
  protocolBinding: string;
  userId: string;
  authenticationMethod: string;
};

export function buildSessionData(
  ssoFlow: DerivedSsoFlow,
  authnRequestXml?: string,
  responseXml?: string,
): SessionData {
  const authnRequest = authnRequestXml ? parseSamlpAuthnRequestXml(authnRequestXml) : undefined;
  const response = responseXml ? parseSamlpResponseXml(responseXml) : undefined;

  // Extract fields (fall back to "N/A" if error or undefined)
  const samlVersion =
    authnRequest && !(authnRequest instanceof Error) && !(authnRequest.$version instanceof Error)
      ? authnRequest.$version
      : "N/A";

  const protocolBinding =
    authnRequest &&
    !(authnRequest instanceof Error) &&
    authnRequest.$protocolBinding &&
    !(authnRequest.$protocolBinding instanceof Error)
      ? authnRequest.$protocolBinding
      : "N/A";

  const missingAssertionText =
    response && !(response instanceof Error) && 0 < response.encryptedAssertionCount
      ? "Encrypted (decryption not supported)"
      : "N/A";

  const userId = (() => {
    if (!response || response instanceof Error) return "N/A";
    const assertions = response.assertions;
    if (!assertions || assertions instanceof Error) return missingAssertionText;
    const assertion = assertions[0];
    if (!assertion || assertion instanceof Error) return "N/A";
    const subject = assertion.subject;
    if (!subject || subject instanceof Error) return "N/A";
    const nameId = subject.nameId;
    if (!nameId || nameId instanceof Error) return "N/A";
    if (nameId.$$content instanceof Error) return "N/A";
    return nameId.$$content;
  })();

  const authenticationMethod = (() => {
    if (!response || response instanceof Error) return "N/A";
    const assertions = response.assertions;
    if (!assertions || assertions instanceof Error) return missingAssertionText;
    const assertion = assertions[0];
    if (!assertion || assertion instanceof Error) return "N/A";
    const authnStatements = assertion.authnStatements;
    if (!authnStatements || authnStatements instanceof Error) return "N/A";
    const authnStatement = authnStatements[0];
    if (!authnStatement || authnStatement instanceof Error) return "N/A";
    const authnContext = authnStatement.authnContext;
    if (!authnContext || authnContext instanceof Error) return "N/A";
    const classRef = authnContext.authnContextClassRef;
    if (!classRef || classRef instanceof Error) return "N/A";
    if (classRef.$$content instanceof Error) return "N/A";
    return classRef.$$content;
  })();

  return {
    sessionStartTime:
      ssoFlow.startedAt !== undefined
        ? toLocalDateTimeText(ssoFlow.startedAt, { withOffset: true })
        : "N/A",
    sessionEndTime:
      ssoFlow.endedAt !== undefined
        ? toLocalDateTimeText(ssoFlow.endedAt, { withOffset: true })
        : "N/A",
    serviceProvider: ssoFlow.sp ?? "N/A",
    identityProvider: ssoFlow.idp ?? "N/A",
    flowType: getFlowTypeLabel(ssoFlow.initiator),
    samlVersion,
    samlProfile: "Web Browser SSO Profile",
    protocolBinding,
    userId,
    authenticationMethod,
  };
}

function getFlowTypeLabel(initiator: SsoFlowInitiator | undefined): string {
  switch (initiator) {
    case "sp":
      return "SP-Initiated SSO";
    case "idp":
      return "IdP-Initiated SSO";
    case undefined:
      return "N/A";
  }
}

type SessionResult = {
  status: string;
  description: string;
  statusMessage?: string;
};

export function buildSessionResult(
  ssoFlow: DerivedSsoFlow,
  _authnRequestXml?: string,
  responseXml?: string,
): SessionResult {
  if (ssoFlow.idpHttpErrorStatusCode !== undefined) {
    return {
      status:
        `HTTP ${ssoFlow.idpHttpErrorStatusCode} ${getHttpStatusText(ssoFlow.idpHttpErrorStatusCode)}`.trimEnd(),
      description: "The Identity Provider returned an HTTP error instead of a SAML Response.",
    };
  }

  if (!responseXml) {
    return {
      status: "Unknown",
      description: "SAML Response was not captured.",
    };
  }

  const parsed = parseSamlpResponseXml(responseXml);
  if (parsed instanceof Error) {
    return {
      status: "Unknown",
      description: "Failed to parse SAML Response XML.",
    };
  }

  const status = unwrap(parsed.status);
  const statusMessage = status?.statusMessage;
  const statusCode = unwrap(status?.statusCode);
  const value = unwrap(statusCode?.$value);
  if (!value) {
    return {
      status: "Unknown",
      description: "StatusCode value not found in SAML Response.",
      statusMessage,
    };
  }
  const shortStatusCode = value.split(":").pop()!;

  const subStatusCode = statusCode?.statusCode;
  const subValue = unwrap(subStatusCode?.$value);
  const subShortStatusCode = subValue?.split(":").pop();

  return subShortStatusCode
    ? {
        status: `${shortStatusCode}:${subShortStatusCode}`,
        description: `${describeStatusCode(shortStatusCode)} ${describeStatusCode(subShortStatusCode)}`,
        statusMessage,
      }
    : {
        status: shortStatusCode,
        description: describeStatusCode(shortStatusCode),
        statusMessage,
      };
}

function describeStatusCode(shortStatusCode: string): string {
  // from SAML Core 2.0, Section 3.2.2.2
  const descriptions: Record<string, string> = {
    // top-level status codes
    Success: "The Identity Provider returned a Response with the status code Success.",
    Requester: "The request could not be performed due to an error on the part of the requester.",
    Responder:
      "The request could not be performed due to an error on the part of the SAML responder or SAML authority.",
    VersionMismatch:
      "The SAML responder could not process the request because the version of the request message was incorrect.",

    // second-level status codes
    AuthnFailed: "The responding provider was unable to successfully authenticate the principal.",
    InvalidAttrNameOrValue:
      "Unexpected or invalid content was encountered within an Attribute or AttributeValue element.",
    InvalidNameIDPolicy:
      "The responding provider cannot or will not support the requested name identifier policy.",
    NoAuthnContext:
      "The specified authentication context requirements cannot be met by the responder.",
    NoAvailableIDP:
      "Used by an intermediary to indicate that none of the supported identity provider Loc elements in an IDPList can be resolved or that none of the supported identity providers are available.",
    NoPassive:
      "The responding provider cannot authenticate the principal passively, as has been requested.",
    NoSupportedIDP:
      "None of the identity providers in the IDPList are supported by the intermediary.",
    PartialLogout:
      "The session authority was not able to propagate logout to all other session participants.",
    ProxyCountExceeded:
      "The responding provider cannot authenticate the principal directly and is not permitted to proxy the request further.",
    RequestDenied:
      "The SAML responder or SAML authority is able to process the request but has chosen not to respond.",
    RequestUnsupported: "The SAML responder or SAML authority does not support the request.",
    RequestVersionDeprecated:
      "The SAML responder cannot process any requests with the protocol version specified in the request.",
    RequestVersionTooHigh:
      "The SAML responder cannot process the request because the protocol version specified in the request message is a major upgrade from the highest protocol version supported by the responder.",
    RequestVersionTooLow: "The protocol version specified in the request message is too low.",
    ResourceNotRecognized:
      "The resource value provided in the request message is invalid or unrecognized.",
    TooManyResponses:
      "The response message would contain more elements than the SAML responder is able to return.",
    UnknownAttrProfile:
      "An entity that has no knowledge of a particular attribute profile has been presented with an attribute drawn from that profile.",
    UnknownPrincipal:
      "The responding provider does not recognize the principal specified or implied by the request.",
    UnsupportedBinding:
      "The SAML responder cannot properly fulfill the request using the protocol binding specified in the request.",
  };

  return Object.hasOwn(descriptions, shortStatusCode) ? descriptions[shortStatusCode]! : "";
}

//
// SamlDetails
//

type SamlMessageDetails = {
  sections: SamlMessageSection[];
  rawXml: string;
};

type SamlMessageSection = {
  title: string;
  fields: SamlMessageField[];
};

type SamlMessageField = {
  name: string;
  value: string;
  description: string;
};

export function buildAuthnRequestDetails(rawXml: string): SamlMessageDetails | undefined {
  const parsed = parseSamlpAuthnRequestXml(rawXml);
  if (parsed instanceof Error) {
    return undefined;
  }

  const conditions = unwrap(parsed.conditions);
  const audienceRestrictions = unwrap(conditions?.audienceRestrictions);
  const audiences = unwrap(audienceRestrictions?.[0]?.audiences);
  const requestedAuthnContext = unwrap(parsed.requestedAuthnContext);

  const sections: SamlMessageSection[] = [
    {
      title: "AuthnRequest",
      fields: [
        {
          name: "ID",
          value: unwrap(parsed.$id) ?? "",
          description: "Unique identifier for this request",
        },
        {
          name: "Version",
          value: unwrap(parsed.$version) ?? "",
          description: "SAML protocol version",
        },
        {
          name: "IssueInstant",
          value: unwrap(parsed.$issueInstant) ?? "",
          description: "Time when the request was issued",
        },
        {
          name: "ForceAuthn",
          value: unwrap(parsed.$forceAuthn) ?? "",
          description: "Whether re-authentication is required",
        },
        {
          name: "IsPassive",
          value: unwrap(parsed.$isPassive) ?? "",
          description: "Whether the IdP must not interact with the user",
        },
        {
          name: "ProtocolBinding",
          value: unwrap(parsed.$protocolBinding) ?? "",
          description: "Protocol binding for the response",
        },
        {
          name: "Destination",
          value: unwrap(parsed.$destination) ?? "",
          description: "IdP endpoint URL",
        },
        {
          name: "AssertionConsumerServiceURL",
          value: unwrap(parsed.$assertionConsumerServiceUrl) ?? "",
          description: "URL where the response should be sent",
        },
        {
          name: "ProviderName",
          value: unwrap(parsed.$providerName) ?? "",
          description: "Human-readable name of the SP",
        },
        {
          name: "AssertionConsumerServiceIndex",
          value: unwrap(parsed.$assertionConsumerServiceIndex) ?? "",
          description: "Index of the SP endpoint where the response should be sent",
        },
        {
          name: "AttributeConsumingServiceIndex",
          value: unwrap(parsed.$attributeConsumingServiceIndex) ?? "",
          description: "Index of the attribute set the SP requests",
        },
      ].filter((f) => f.value !== ""),
    },
    {
      title: "Issuer",
      fields: [
        {
          name: "Issuer",
          value: unwrap(unwrap(parsed.issuer)?.$$content) ?? "",
          description: "SP entity ID",
        },
      ].filter((f) => f.value !== ""),
    },
    {
      title: "NameIDPolicy",
      fields: [
        {
          name: "Format",
          value: unwrap(unwrap(parsed.nameIdPolicy)?.$format) ?? "",
          description: "Requested name identifier format",
        },
        {
          name: "AllowCreate",
          value: unwrap(unwrap(parsed.nameIdPolicy)?.$allowCreate) ?? "",
          description: "Whether the IdP may create a new identifier",
        },
        {
          name: "SPNameQualifier",
          value: unwrap(unwrap(parsed.nameIdPolicy)?.$spNameQualifier) ?? "",
          description: "SP or affiliation in whose namespace the identifier is requested",
        },
      ].filter((f) => f.value !== ""),
    },
    {
      title: "RequestedAuthnContext",
      fields: [
        {
          name: "Comparison",
          value: unwrap(requestedAuthnContext?.$comparison) ?? "",
          description: "How the IdP compares the requested contexts",
        },
        ...(unwrap(requestedAuthnContext?.authnContextClassRefs)?.map((r) => ({
          name: "AuthnContextClassRef",
          value: unwrap(r.$$content) ?? "",
          description: "Requested authentication context class, most preferred first",
        })) ?? []),
        ...(unwrap(requestedAuthnContext?.authnContextDeclRefs)?.map((r) => ({
          name: "AuthnContextDeclRef",
          value: unwrap(r.$$content) ?? "",
          description: "Requested authentication context declaration, most preferred first",
        })) ?? []),
      ].filter((f) => f.value !== ""),
    },
    {
      title: "Conditions",
      fields: [
        {
          name: "NotBefore",
          value: unwrap(conditions?.$notBefore) ?? "",
          description: "Validity start",
        },
        {
          name: "NotOnOrAfter",
          value: unwrap(conditions?.$notOnOrAfter) ?? "",
          description: "Validity end",
        },
        ...(audiences?.map((a) => ({
          name: "Audience",
          value: unwrap(a?.$$content) ?? "",
          description: "Intended audience",
        })) ?? []),
      ].filter((f) => f.value !== ""),
    },
    {
      title: "AuthnRequest Signature",
      fields: buildSignatureFields(parsed.signature),
    },
  ].filter((s) => 0 < s.fields.length);

  return { sections, rawXml };
}

export function buildResponseDetails(rawXml: string): SamlMessageDetails | undefined {
  const parsed = parseSamlpResponseXml(rawXml);
  if (parsed instanceof Error) {
    return undefined;
  }

  const assertions = unwrap(parsed.assertions);
  const assertion = assertions?.[0];
  const subject = unwrap(assertion?.subject);
  const nameId = unwrap(subject?.nameId);
  const subjectConfirmations = unwrap(subject?.subjectConfirmations);
  const subjectConfirmation = subjectConfirmations?.[0];
  const subjectConfirmationData = unwrap(subjectConfirmation?.subjectConfirmationData);
  const conditions = unwrap(assertion?.conditions);
  const audienceRestrictions = unwrap(conditions?.audienceRestrictions);
  const audiences = unwrap(audienceRestrictions?.[0]?.audiences);
  const authnStatements = unwrap(assertion?.authnStatements);
  const authnStatement = authnStatements?.[0];
  const authnContext = unwrap(authnStatement?.authnContext);
  const attributeStatements = unwrap(assertion?.attributeStatements);
  const attributes = unwrap(attributeStatements?.[0]?.attributes);

  const status = unwrap(parsed.status);

  const sections: SamlMessageSection[] = [
    {
      title: "Response",
      fields: [
        { name: "ID", value: unwrap(parsed.$id) ?? "", description: "Unique identifier" },
        { name: "Version", value: unwrap(parsed.$version) ?? "", description: "SAML version" },
        {
          name: "IssueInstant",
          value: unwrap(parsed.$issueInstant) ?? "",
          description: "Issue time",
        },
        {
          name: "Destination",
          value: unwrap(parsed.$destination) ?? "",
          description: "SP endpoint",
        },
        {
          name: "InResponseTo",
          value: unwrap(parsed.$inResponseTo) ?? "",
          description: "Request ID",
        },
        {
          name: "Issuer",
          value: unwrap(unwrap(parsed.issuer)?.$$content) ?? "",
          description: "IdP entity ID",
        },
        {
          name: "EncryptedAssertion",
          value: 0 < parsed.encryptedAssertionCount ? String(parsed.encryptedAssertionCount) : "",
          description: "Number of encrypted assertions (decryption not supported)",
        },
      ].filter((f) => f.value !== ""),
    },
    {
      title: "Status",
      fields: [
        {
          name: "StatusCode",
          value: unwrap(unwrap(status?.statusCode)?.$value) ?? "",
          description: "Response status",
        },
        {
          name: "StatusMessage",
          value: status?.statusMessage ?? "",
          description: "Message from the SAML responder",
        },
        {
          name: "StatusDetail",
          value: status?.hasStatusDetail ? "Present (content not displayed)" : "",
          description: "Additional status details",
        },
      ].filter((f) => f.value !== ""),
    },
    {
      title: "Response Signature",
      fields: buildSignatureFields(parsed.signature),
    },
    {
      title: "Subject",
      fields: [
        { name: "NameID", value: unwrap(nameId?.$$content) ?? "", description: "User identifier" },
        { name: "NameID Format", value: unwrap(nameId?.$format) ?? "", description: "Format" },
        {
          name: "NameID NameQualifier",
          value: unwrap(nameId?.$nameQualifier) ?? "",
          description: "IdP that qualifies the identifier",
        },
        {
          name: "NameID SPNameQualifier",
          value: unwrap(nameId?.$spNameQualifier) ?? "",
          description: "SP or affiliation that qualifies the identifier",
        },
        {
          name: "SubjectConfirmation Method",
          value: unwrap(subjectConfirmation?.$method) ?? "",
          description: "Confirmation method",
        },
        {
          name: "SubjectConfirmationData InResponseTo",
          value: unwrap(subjectConfirmationData?.$inResponseTo) ?? "",
          description: "Corresponding request ID",
        },
        {
          name: "SubjectConfirmationData NotOnOrAfter",
          value: unwrap(subjectConfirmationData?.$notOnOrAfter) ?? "",
          description: "Confirmation expiration",
        },
        {
          name: "SubjectConfirmationData Recipient",
          value: unwrap(subjectConfirmationData?.$recipient) ?? "",
          description: "Intended recipient",
        },
        {
          name: "SubjectConfirmationData Address",
          value: unwrap(subjectConfirmationData?.$address) ?? "",
          description: "Client address allowed to present the assertion",
        },
      ].filter((f) => f.value !== ""),
    },
    {
      title: "Assertion",
      fields: [
        { name: "ID", value: unwrap(assertion?.$id) ?? "", description: "Unique identifier" },
        {
          name: "IssueInstant",
          value: unwrap(assertion?.$issueInstant) ?? "",
          description: "Issue time",
        },
        { name: "Version", value: unwrap(assertion?.$version) ?? "", description: "SAML version" },
        {
          name: "Issuer",
          value: unwrap(unwrap(assertion?.issuer)?.$$content) ?? "",
          description: "IdP entity ID",
        },
      ].filter((f) => f.value !== ""),
    },
    {
      title: "Assertion Signature",
      fields: buildSignatureFields(assertion?.signature),
    },
    {
      title: "Conditions",
      fields: [
        {
          name: "NotBefore",
          value: unwrap(conditions?.$notBefore) ?? "",
          description: "Validity start",
        },
        {
          name: "NotOnOrAfter",
          value: unwrap(conditions?.$notOnOrAfter) ?? "",
          description: "Validity end",
        },
        ...(audiences?.map((a) => ({
          name: "Audience",
          value: unwrap(a?.$$content) ?? "",
          description: "Intended audience",
        })) ?? []),
      ].filter((f) => f.value !== ""),
    },
    {
      title: "AttributeStatement",
      fields:
        attributes
          ?.flatMap((attr) => {
            const attrName = unwrap(attr?.$name);
            const attrValues = unwrap(attr?.attributeValues);
            if (!attrName || !attrValues) return [];
            // Extract short name from URI (e.g., ".../claims/tenantid" -> "tenantid")
            const shortName = attrName.split("/").pop() ?? attrName;
            const friendlyName = unwrap(attr?.$friendlyName) ?? "";
            return attrValues.map((v) => ({
              name: shortName,
              value: unwrap(v?.$$content) ?? "",
              description: friendlyName,
            }));
          })
          .filter((f) => f.value !== "") ?? [],
    },
    {
      title: "AuthnStatement",
      fields: [
        {
          name: "AuthnInstant",
          value: unwrap(authnStatement?.$authnInstant) ?? "",
          description: "Authentication time",
        },
        {
          name: "SessionIndex",
          value: unwrap(authnStatement?.$sessionIndex) ?? "",
          description: "Session identifier",
        },
        {
          name: "SessionNotOnOrAfter",
          value: unwrap(authnStatement?.$sessionNotOnOrAfter) ?? "",
          description: "Session expiration",
        },
        {
          name: "AuthnContextClassRef",
          value: unwrap(unwrap(authnContext?.authnContextClassRef)?.$$content) ?? "",
          description: "Authentication context class",
        },
        {
          name: "AuthnContextDeclRef",
          value: unwrap(unwrap(authnContext?.authnContextDeclRef)?.$$content) ?? "",
          description: "Authentication context declaration",
        },
        ...(unwrap(authnContext?.authenticatingAuthorities)?.map((a) => ({
          name: "AuthenticatingAuthority",
          value: unwrap(a.$$content) ?? "",
          description: "Other authority involved in the authentication",
        })) ?? []),
      ].filter((f) => f.value !== ""),
    },
  ].filter((s) => 0 < s.fields.length);

  return { sections, rawXml };
}

function buildSignatureFields(
  dsSignatureOrError: DsSignature | Error | undefined,
): SamlMessageField[] {
  const dsSignature = unwrap(dsSignatureOrError);
  const dsSignedInfo = unwrap(dsSignature?.signedInfo);
  const canonicalizationMethod = unwrap(dsSignedInfo?.canonicalizationMethod);
  const canonicalizationInclusiveNamespaces = unwrap(canonicalizationMethod?.inclusiveNamespaces);
  const dsReference = unwrap(dsSignedInfo?.reference);
  const transforms = unwrap(dsReference?.transforms);
  const dsKeyInfo = unwrap(dsSignature?.keyInfo);
  const dsX509Data = unwrap(dsKeyInfo?.x509Data);

  return [
    {
      name: "CanonicalizationMethod",
      value: unwrap(canonicalizationMethod?.$algorithm) ?? "",
      description: "Canonicalization algorithm",
    },
    {
      name: "CanonicalizationMethod PrefixList",
      value: unwrap(canonicalizationInclusiveNamespaces?.$prefixList) ?? "",
      description: "Namespace prefixes kept by exclusive canonicalization",
    },
    {
      name: "SignatureMethod",
      value: unwrap(unwrap(dsSignedInfo?.signatureMethod)?.$algorithm) ?? "",
      description: "Signature algorithm",
    },
    {
      name: "Reference URI",
      value: unwrap(dsReference?.$uri) ?? "",
      description: "Signed element reference",
    },
    ...(transforms?.flatMap((t) => [
      {
        name: "Transform",
        value: unwrap(t.$algorithm) ?? "",
        description: "Transform algorithm",
      },
      {
        name: "Transform PrefixList",
        value: unwrap(unwrap(t.inclusiveNamespaces)?.$prefixList) ?? "",
        description: "Namespace prefixes kept by exclusive canonicalization",
      },
    ]) ?? []),
    {
      name: "DigestMethod",
      value: unwrap(unwrap(dsReference?.digestMethod)?.$algorithm) ?? "",
      description: "Digest algorithm",
    },
    {
      name: "DigestValue",
      value: unwrap(unwrap(dsReference?.digestValue)?.$$content) ?? "",
      description: "Digest value",
    },
    {
      name: "SignatureValue",
      value: unwrap(unwrap(dsSignature?.signatureValue)?.$$content) ?? "",
      description: "Signature value",
    },
    {
      name: "KeyName",
      value: unwrap(unwrap(dsKeyInfo?.keyName)?.$$content) ?? "",
      description: "Key identifier",
    },
    {
      name: "X509Certificate",
      value: unwrap(unwrap(dsX509Data?.x509Certificate)?.$$content) ?? "",
      description: "X.509 certificate",
    },
  ].filter((f) => f.value !== "");
}

// Convert Error to undefined for easier handling
function unwrap<T>(value: T | Error | undefined): T | undefined {
  if (value === undefined || value instanceof Error) {
    return undefined;
  }
  return value;
}

//
// HttpDetails
//

type HttpMessageDetails = HttpRequestDetails | HttpResponseDetails;

type HttpMessageDetailsBase = {
  headers: Protocol.Fetch.HeaderEntry[];
  body: string | undefined;
};

export type HttpRequestDetails = HttpMessageDetailsBase & {
  kind: "request";
  method: string;
  url: string;
};

export type HttpResponseDetails = HttpMessageDetailsBase & {
  kind: "response";
  requestMethod: string;
  requestUrl: string;
  statusCode: number;
  statusText: string;
};

export function buildHttpMessageDetails(httpMessage: HttpMessage): HttpMessageDetails {
  if (httpMessage.type === "Request") {
    return {
      kind: "request",
      method: httpMessage.method,
      url: httpMessage.url,
      headers: httpMessage.headers,
      body: httpMessage.body,
    };
  } else {
    return {
      kind: "response",
      statusCode: httpMessage.statusCode,
      statusText: getHttpStatusText(httpMessage.statusCode),
      requestMethod: httpMessage.method,
      requestUrl: httpMessage.url,
      headers: httpMessage.headers,
      body: httpMessage.body,
    };
  }
}
