/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import { type DerivedSsoFlow } from "@/core/sso/sso-flow.ts";
import {
  buildAuthnRequestDetails,
  buildHttpMessageDetails,
  buildResponseDetails,
  buildSessionData,
  buildSessionResult,
} from "./content-builders.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

//
// Helpers
//

function makeSsoFlow(overrides: Partial<DerivedSsoFlow> = {}): DerivedSsoFlow {
  return {
    id: "sso-flow-1",
    protocol: "saml",
    imported: false,
    live: false,
    missingSamlLogTypes: [],
    ...overrides,
  };
}

const sampleAuthnRequestXml = `
<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
                    xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
                    ID="identifier_1"
                    Version="2.0"
                    IssueInstant="2004-12-05T09:21:59Z"
                    ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"
                    AssertionConsumerServiceURL="https://sp.example.com/SAML2/SSO/POST"
                    ProviderName="My Service"
                    Destination="https://idp.example.org/SAML2/SSO/Redirect">
  <saml:Issuer>https://sp.example.com/SAML2</saml:Issuer>
  <samlp:NameIDPolicy AllowCreate="true"
                      Format="urn:oasis:names:tc:SAML:2.0:nameid-format:transient"/>
</samlp:AuthnRequest>
`.trim();

const encryptedResponseXml = `
<samlp:Response
  xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
  xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
  xmlns:xenc="http://www.w3.org/2001/04/xmlenc#"
  ID="_resp456"
  Version="2.0"
  IssueInstant="2026-01-01T00:00:05Z">
  <saml:Issuer>https://idp.example.org</saml:Issuer>
  <samlp:Status>
    <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/>
  </samlp:Status>
  <saml:EncryptedAssertion>
    <xenc:EncryptedData Type="http://www.w3.org/2001/04/xmlenc#Element">
      <xenc:EncryptionMethod Algorithm="http://www.w3.org/2009/xmlenc11#aes256-gcm"/>
      <xenc:CipherData>
        <xenc:CipherValue>c3ludGhldGljLWNpcGhlcnRleHQ=</xenc:CipherValue>
      </xenc:CipherData>
    </xenc:EncryptedData>
  </saml:EncryptedAssertion>
</samlp:Response>
`.trim();

const sampleResponseXml = `
<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
                xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
                ID="identifier_2"
                InResponseTo="identifier_1"
                Version="2.0"
                IssueInstant="2004-12-05T09:22:05Z"
                Destination="https://sp.example.com/SAML2/SSO/POST">
  <saml:Issuer>https://idp.example.org/SAML2</saml:Issuer>
  <samlp:Status>
    <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/>
  </samlp:Status>
  <saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
                  ID="identifier_3"
                  Version="2.0"
                  IssueInstant="2004-12-05T09:22:05Z">
    <saml:Issuer>https://idp.example.org/SAML2</saml:Issuer>
    <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
      <ds:SignedInfo>
        <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>
        <ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>
        <ds:Reference URI="#identifier_3">
          <ds:Transforms>
            <ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>
            <ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>
          </ds:Transforms>
          <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
          <ds:DigestValue>J/IW/jR0Ofzqcg4l0kf2bLifCn5C8Aj5mlqV3ELsHeU=</ds:DigestValue>
        </ds:Reference>
      </ds:SignedInfo>
      <ds:SignatureValue>nlBSVEsKGfuKTRRwzFcumtUxA9hQEaTgEHzRaeQTZE1ZphvQIm+OAd0LdlYBjHSYcKnhq1HaoPendbsuc3o+2KLaQfdf+HyqDWY3Fe7EE6fpGq0f086vkGC+mOI6+54dRhNJKnYedXW6KFMZlsY74xLr66TRtQXFiBVQaaiO+Y/Pk9xlEKUUjjId/x671r9+3gkRELudynf3WGqvbs361ausgz3QVlCNi4syH/LgViXOpR0n6yenz+QC0G2a3C4sFseg7Lx5LHMg0Y9xk7Qk1N++yf+7kNajIDtjq0XSXbYnBzgZW/RsYXTMtZVQf49c2+3HdQb/jGwATmcq5MAkKA==</ds:SignatureValue>
      <ds:KeyInfo>
        <ds:KeyName>my-signing-key</ds:KeyName>
        <ds:X509Data>
          <ds:X509Certificate>MIIDFTCCAf2gAwIBAgIUGYcGKbsf6+m08mThOLj59WThhiQwDQYJKoZIhvcNAQELBQAwGjEYMBYGA1UEAwwPaWRwLmV4YW1wbGUub3JnMB4XDTI2MDUyOTA2MTM0MVoXDTI5MDUyODA2MTM0MVowGjEYMBYGA1UEAwwPaWRwLmV4YW1wbGUub3JnMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEApTn9Q9HuDb5A1nF+Z0z1NY+dlmeYoZZnhXtvzuUPYsvpnp4+X+7BbRxEltMz7KOkhDCR/K5dDlBxS9hHldlxH5tju5Vu3c+x4iWhbSRKWkGSXSNW72XAkNzbJACmJ4dBPKsh+CDvj0JKvJuj+ONBQpMJkxUTUXZyXauL3rDZ6qXUJw3HSvcmzUR6HgHK08b/exg6x2YzprU3u4ogU4/snJrfoQEWOBcSW9/w+zutihnisBpLis/Vaydx5MYoqThulLFc8GLQGrnOtSpAMzDxkFgNWPtWLINbSrbqWUd1qoB9I2EJBVtWCExODE5gEe+H/Z4OHBxWsc8ThIYRYxwSyQIDAQABo1MwUTAdBgNVHQ4EFgQUovOstcXogUkQpF3YsvaI+pBLd18wHwYDVR0jBBgwFoAUovOstcXogUkQpF3YsvaI+pBLd18wDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEANWqSTPYT1GaTr0UU5XDodj753jLyRTuh66cNgtYXxAq2V6G/JlIvZa90u1omI/ZCc6kI76YGd1U3lfCZSWjzyrieoqJQSIWy7EfrdTiQjszCMIibow6l/oi3cmoYn+hTwI0zf2xyZzYOTU0BrHUPc43Hiog9bTcEQt2gE5Cks+RXZt1+vGPFumkrVdcc5I29gwThJHKdq22rMqb+u7Vmn7MsoBnVirwLyZcuaZ29WbKVDZ852HbzDJI8B/4QvJ52Kff6JriCXhFPWjjs54giSpdavSB2f1ucD3XxD2p3Q44UmVP3/Putlu4COmCiLcUD0b9yOYe3NooNFg0IDvHgUQ==</ds:X509Certificate>
        </ds:X509Data>
      </ds:KeyInfo>
    </ds:Signature>
    <saml:Subject>
      <saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:transient">
        3f7b3dcf-1674-4ecd-92c8-1544f346baf8
      </saml:NameID>
      <saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">
        <saml:SubjectConfirmationData InResponseTo="identifier_1"
                                      Recipient="https://sp.example.com/SAML2/SSO/POST"
                                      NotOnOrAfter="2004-12-05T09:27:05Z"/>
      </saml:SubjectConfirmation>
    </saml:Subject>
    <saml:Conditions NotBefore="2004-12-05T09:17:05Z"
                     NotOnOrAfter="2004-12-05T09:27:05Z">
      <saml:AudienceRestriction>
        <saml:Audience>https://sp.example.com/SAML2</saml:Audience>
      </saml:AudienceRestriction>
    </saml:Conditions>
    <saml:AuthnStatement AuthnInstant="2004-12-05T09:22:00Z"
                         SessionIndex="identifier_3"
                         SessionNotOnOrAfter="2004-12-05T17:22:05Z">
      <saml:AuthnContext>
        <saml:AuthnContextClassRef>
          urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport
        </saml:AuthnContextClassRef>
      </saml:AuthnContext>
    </saml:AuthnStatement>
    <saml:AttributeStatement>
      <saml:Attribute Name="http://schemas.example.org/claims/displayname">
        <saml:AttributeValue>Foo Bar</saml:AttributeValue>
      </saml:Attribute>
      <saml:Attribute Name="http://schemas.example.org/claims/emailaddress">
        <saml:AttributeValue>foo@example.com</saml:AttributeValue>
      </saml:Attribute>
      <saml:Attribute Name="http://schemas.example.org/claims/givenname">
        <saml:AttributeValue>Foo</saml:AttributeValue>
      </saml:Attribute>
      <saml:Attribute Name="http://schemas.example.org/claims/surname">
        <saml:AttributeValue>Bar</saml:AttributeValue>
      </saml:Attribute>
    </saml:AttributeStatement>
  </saml:Assertion>
</samlp:Response>
`.trim();

const qualifiedResponseXml = `
<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
                xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
                ID="_resp789"
                Version="2.0"
                IssueInstant="2026-01-01T00:00:05Z">
  <saml:Issuer>https://idp.example.org</saml:Issuer>
  <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
    <ds:SignedInfo>
      <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#">
        <ec:InclusiveNamespaces xmlns:ec="http://www.w3.org/2001/10/xml-exc-c14n#" PrefixList="#default samlp"/>
      </ds:CanonicalizationMethod>
      <ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>
      <ds:Reference URI="#_resp789">
        <ds:Transforms>
          <ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>
          <ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#">
            <ec:InclusiveNamespaces xmlns:ec="http://www.w3.org/2001/10/xml-exc-c14n#" PrefixList="xs"/>
          </ds:Transform>
        </ds:Transforms>
        <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
        <ds:DigestValue>c3ludGhldGljLWRpZ2VzdA==</ds:DigestValue>
      </ds:Reference>
    </ds:SignedInfo>
    <ds:SignatureValue>c3ludGhldGljLXNpZ25hdHVyZQ==</ds:SignatureValue>
  </ds:Signature>
  <samlp:Status>
    <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/>
  </samlp:Status>
  <saml:Assertion ID="_assert789" Version="2.0" IssueInstant="2026-01-01T00:00:05Z">
    <saml:Issuer>https://idp.example.org</saml:Issuer>
    <saml:Subject>
      <saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent"
                   NameQualifier="https://idp.example.org"
                   SPNameQualifier="https://sp.example.com">c3ludGhldGljLXBlcnNpc3RlbnQtaWQ=</saml:NameID>
      <saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">
        <saml:SubjectConfirmationData Recipient="https://sp.example.com/acs"
                                      NotOnOrAfter="2026-01-01T00:05:05Z"
                                      Address="192.0.2.10"/>
      </saml:SubjectConfirmation>
    </saml:Subject>
    <saml:AuthnStatement AuthnInstant="2026-01-01T00:00:00Z">
      <saml:AuthnContext>
        <saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef>
        <saml:AuthnContextDeclRef>https://idp.example.org/authn-decl</saml:AuthnContextDeclRef>
        <saml:AuthenticatingAuthority>https://upstream1.example.net</saml:AuthenticatingAuthority>
        <saml:AuthenticatingAuthority>https://upstream2.example.net</saml:AuthenticatingAuthority>
      </saml:AuthnContext>
    </saml:AuthnStatement>
    <saml:AttributeStatement>
      <saml:Attribute Name="urn:oid:0.9.2342.19200300.100.1.3"
                      NameFormat="urn:oasis:names:tc:SAML:2.0:attrname-format:uri"
                      FriendlyName="mail">
        <saml:AttributeValue>user@example.com</saml:AttributeValue>
      </saml:Attribute>
    </saml:AttributeStatement>
  </saml:Assertion>
</samlp:Response>
`.trim();

//
// Tests
//

describe("buildSessionData", () => {
  it("maps SSO flow fields", () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    const ssoFlow = makeSsoFlow({
      startedAt: "2026-01-01T00:00:00Z",
      endedAt: "2026-01-01T00:01:00Z",
      sp: "sp.example.com",
      idp: "idp.example.org",
    });

    const result = buildSessionData(ssoFlow);

    expect(result.sessionStartTime).toBe("2026-01-01 09:00:00.000 +09:00");
    expect(result.sessionEndTime).toBe("2026-01-01 09:01:00.000 +09:00");
    expect(result.serviceProvider).toBe("sp.example.com");
    expect(result.identityProvider).toBe("idp.example.org");
  });

  it("falls back to N/A when SSO flow optional fields are missing", () => {
    const ssoFlow = makeSsoFlow();

    const result = buildSessionData(ssoFlow);

    expect(result.sessionStartTime).toBe("N/A");
    expect(result.sessionEndTime).toBe("N/A");
    expect(result.serviceProvider).toBe("N/A");
    expect(result.identityProvider).toBe("N/A");
    expect(result.flowType).toBe("N/A");
  });

  it.each([
    ["sp", "SP-Initiated SSO"],
    ["idp", "IdP-Initiated SSO"],
  ] as const)("shows the flow type when initiator is %s", (initiator, expected) => {
    const result = buildSessionData(makeSsoFlow({ initiator }));

    expect(result.flowType).toBe(expected);
  });

  it("falls back to N/A for XML-derived fields when no XML is provided", () => {
    const result = buildSessionData(makeSsoFlow());

    expect(result.samlVersion).toBe("N/A");
    expect(result.protocolBinding).toBe("N/A");
    expect(result.userId).toBe("N/A");
    expect(result.authenticationMethod).toBe("N/A");
  });

  it("extracts samlVersion and protocolBinding from authnRequestXml", () => {
    const result = buildSessionData(makeSsoFlow(), sampleAuthnRequestXml);

    expect(result.samlVersion).toBe("2.0");
    expect(result.protocolBinding).toBe("urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST");
  });

  it("extracts userId from responseXml", () => {
    const result = buildSessionData(makeSsoFlow(), undefined, sampleResponseXml);

    expect(result.userId).toBe("3f7b3dcf-1674-4ecd-92c8-1544f346baf8");
  });

  it("extracts authenticationMethod from responseXml", () => {
    const result = buildSessionData(makeSsoFlow(), undefined, sampleResponseXml);

    expect(result.authenticationMethod).toBe(
      "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport",
    );
  });

  it("shows that the assertion is encrypted when the Response has only EncryptedAssertion", () => {
    const result = buildSessionData(makeSsoFlow(), undefined, encryptedResponseXml);

    expect(result.userId).toBe("Encrypted (decryption not supported)");
    expect(result.authenticationMethod).toBe("Encrypted (decryption not supported)");
  });

  it("uses the plain assertion when the Response also has EncryptedAssertion", () => {
    const plainAssertion = sampleResponseXml.match(/<saml:Assertion[\s\S]*<\/saml:Assertion>/)![0];
    const result = buildSessionData(
      makeSsoFlow(),
      undefined,
      encryptedResponseXml.replace("</samlp:Response>", `${plainAssertion}</samlp:Response>`),
    );

    expect(result.userId).toBe("3f7b3dcf-1674-4ecd-92c8-1544f346baf8");
    expect(result.authenticationMethod).toBe(
      "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport",
    );
  });

  it("falls back to N/A when the Response has no assertion at all", () => {
    const result = buildSessionData(
      makeSsoFlow(),
      undefined,
      encryptedResponseXml.replace(
        /<saml:EncryptedAssertion>[\s\S]*<\/saml:EncryptedAssertion>/,
        "",
      ),
    );

    expect(result.userId).toBe("N/A");
    expect(result.authenticationMethod).toBe("N/A");
  });

  it("always sets samlProfile to fixed value", () => {
    const result = buildSessionData(makeSsoFlow());

    expect(result.samlProfile).toBe("Web Browser SSO Profile");
  });

  it("falls back to N/A for invalid XML", () => {
    const result = buildSessionData(makeSsoFlow(), "<not-valid-xml>", "<not-valid-xml>");

    expect(result.samlVersion).toBe("N/A");
    expect(result.protocolBinding).toBe("N/A");
    expect(result.userId).toBe("N/A");
    expect(result.authenticationMethod).toBe("N/A");
  });
});

describe("buildSessionResult", () => {
  it("shows the HTTP error that the IdP returned instead of a SAML Response", () => {
    const result = buildSessionResult(
      makeSsoFlow({ status: "failed", idpHttpErrorStatusCode: 400 }),
    );

    expect(result).toEqual({
      status: "HTTP 400 Bad Request",
      description: "The Identity Provider returned an HTTP error instead of a SAML Response.",
    });
  });

  it("shows only the number of an HTTP error without a known reason phrase", () => {
    const result = buildSessionResult(
      makeSsoFlow({ status: "failed", idpHttpErrorStatusCode: 599 }),
    );

    expect(result.status).toBe("HTTP 599");
  });

  it("returns Unknown when no responseXml is provided", () => {
    const result = buildSessionResult(makeSsoFlow());

    expect(result.status).toBe("Unknown");
    expect(result.description).toBe("SAML Response was not captured.");
  });

  it("returns Success when StatusCode is Success", () => {
    const responseXml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_r1" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/>
        </samlp:Status>
      </samlp:Response>
    `;

    const result = buildSessionResult(makeSsoFlow(), undefined, responseXml);

    expect(result.status).toBe("Success");
    expect(result.description).toBe(
      "The Identity Provider returned a Response with the status code Success.",
    );
    expect(result.description).not.toMatch(/AuthnRequest|valid/);
  });

  it("returns combined status with sub-status code when StatusCode is not Success", () => {
    const responseXml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_r2" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Responder">
            <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:AuthnFailed"/>
          </samlp:StatusCode>
        </samlp:Status>
      </samlp:Response>
    `;

    const result = buildSessionResult(makeSsoFlow(), undefined, responseXml);

    expect(result.status).toBe("Responder:AuthnFailed");
    expect(result.description).toContain("SAML responder");
    expect(result.description).toContain("authenticate the principal");
  });

  it("returns the StatusMessage when the Response has one", () => {
    const responseXml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_r3" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Responder"/>
          <samlp:StatusMessage>User not found</samlp:StatusMessage>
        </samlp:Status>
      </samlp:Response>
    `;

    const result = buildSessionResult(makeSsoFlow(), undefined, responseXml);

    expect(result.status).toBe("Responder");
    expect(result.statusMessage).toBe("User not found");
  });

  it("returns the StatusMessage along with a sub-status code", () => {
    const responseXml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_r5" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Responder">
            <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:AuthnFailed"/>
          </samlp:StatusCode>
          <samlp:StatusMessage>User not found</samlp:StatusMessage>
        </samlp:Status>
      </samlp:Response>
    `;

    const result = buildSessionResult(makeSsoFlow(), undefined, responseXml);

    expect(result.status).toBe("Responder:AuthnFailed");
    expect(result.statusMessage).toBe("User not found");
  });

  it("returns the StatusMessage even when the StatusCode value is missing", () => {
    const responseXml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_r6" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
        <samlp:Status>
          <samlp:StatusCode/>
          <samlp:StatusMessage>User not found</samlp:StatusMessage>
        </samlp:Status>
      </samlp:Response>
    `;

    const result = buildSessionResult(makeSsoFlow(), undefined, responseXml);

    expect(result.status).toBe("Unknown");
    expect(result.statusMessage).toBe("User not found");
  });

  it("returns no statusMessage when the Response has none", () => {
    const result = buildSessionResult(makeSsoFlow(), undefined, sampleResponseXml);

    expect(result.statusMessage).toBeUndefined();
  });

  it("returns Unknown when responseXml is invalid", () => {
    const result = buildSessionResult(makeSsoFlow(), undefined, "<not-valid>");

    expect(result.status).toBe("Unknown");
  });
});

describe("buildAuthnRequestDetails", () => {
  it("returns undefined for invalid XML", () => {
    expect(buildAuthnRequestDetails("<not-authn-request>")).toBeUndefined();
  });

  it("returns rawXml as-is", () => {
    const result = buildAuthnRequestDetails(sampleAuthnRequestXml);

    expect(result?.rawXml).toBe(sampleAuthnRequestXml);
  });

  it("builds AuthnRequest section with expected fields", () => {
    const result = buildAuthnRequestDetails(sampleAuthnRequestXml);
    const section = findSection(result?.sections, "AuthnRequest");

    expect(findField(section, "ID")).toBe("identifier_1");
    expect(findField(section, "Version")).toBe("2.0");
    expect(findField(section, "IssueInstant")).toBe("2004-12-05T09:21:59Z");
    expect(findField(section, "ProtocolBinding")).toBe(
      "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
    );
    expect(findField(section, "Destination")).toBe("https://idp.example.org/SAML2/SSO/Redirect");
    expect(findField(section, "AssertionConsumerServiceURL")).toBe(
      "https://sp.example.com/SAML2/SSO/POST",
    );
    expect(findField(section, "ProviderName")).toBe("My Service");
  });

  it("includes ForceAuthn and IsPassive fields when present", () => {
    const xml = `
      <samlp:AuthnRequest
        xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_req1"
        Version="2.0"
        IssueInstant="2026-01-01T00:00:00Z"
        ForceAuthn="true"
        IsPassive="false">
      </samlp:AuthnRequest>
    `;
    const result = buildAuthnRequestDetails(xml);
    const section = findSection(result?.sections, "AuthnRequest");

    expect(findField(section, "ForceAuthn")).toBe("true");
    expect(findField(section, "IsPassive")).toBe("false");
  });

  it("omits ForceAuthn and IsPassive fields when not present", () => {
    const result = buildAuthnRequestDetails(sampleAuthnRequestXml);
    const section = findSection(result?.sections, "AuthnRequest");

    expect(findField(section, "ForceAuthn")).toBeUndefined();
    expect(findField(section, "IsPassive")).toBeUndefined();
  });

  it("builds Issuer section", () => {
    const result = buildAuthnRequestDetails(sampleAuthnRequestXml);
    const section = findSection(result?.sections, "Issuer");

    expect(findField(section, "Issuer")).toBe("https://sp.example.com/SAML2");
  });

  it("builds NameIDPolicy section", () => {
    const result = buildAuthnRequestDetails(sampleAuthnRequestXml);
    const section = findSection(result?.sections, "NameIDPolicy");

    expect(findField(section, "Format")).toBe(
      "urn:oasis:names:tc:SAML:2.0:nameid-format:transient",
    );
    expect(findField(section, "AllowCreate")).toBe("true");
  });

  it("builds Conditions section when present", () => {
    const xml = `
      <samlp:AuthnRequest
        xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
        ID="_req1"
        Version="2.0"
        IssueInstant="2026-01-01T00:00:00Z">
        <saml:Conditions
          NotBefore="2026-01-01T00:00:00Z"
          NotOnOrAfter="2026-01-01T00:05:00Z">
          <saml:AudienceRestriction>
            <saml:Audience>https://sp.example.com</saml:Audience>
          </saml:AudienceRestriction>
        </saml:Conditions>
      </samlp:AuthnRequest>
    `;
    const result = buildAuthnRequestDetails(xml);
    const section = findSection(result?.sections, "Conditions");

    expect(findField(section, "NotBefore")).toBe("2026-01-01T00:00:00Z");
    expect(findField(section, "NotOnOrAfter")).toBe("2026-01-01T00:05:00Z");
    expect(findField(section, "Audience")).toBe("https://sp.example.com");
  });

  it("omits Conditions section when not present", () => {
    const result = buildAuthnRequestDetails(sampleAuthnRequestXml);
    const section = findSection(result?.sections, "Conditions");

    expect(section).toBeUndefined();
  });

  it("shows the AssertionConsumerServiceIndex and AttributeConsumingServiceIndex", () => {
    const xml = `
      <samlp:AuthnRequest
        xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_req1"
        Version="2.0"
        IssueInstant="2026-01-01T00:00:00Z"
        AssertionConsumerServiceIndex="1"
        AttributeConsumingServiceIndex="2">
      </samlp:AuthnRequest>
    `;
    const result = buildAuthnRequestDetails(xml);
    const section = findSection(result?.sections, "AuthnRequest");

    expect(findField(section, "AssertionConsumerServiceIndex")).toBe("1");
    expect(findField(section, "AttributeConsumingServiceIndex")).toBe("2");
  });

  it("shows the SPNameQualifier of NameIDPolicy", () => {
    const xml = `
      <samlp:AuthnRequest
        xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_req1"
        Version="2.0"
        IssueInstant="2026-01-01T00:00:00Z">
        <samlp:NameIDPolicy
          Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent"
          SPNameQualifier="https://affiliation.example.com"/>
      </samlp:AuthnRequest>
    `;
    const result = buildAuthnRequestDetails(xml);
    const section = findSection(result?.sections, "NameIDPolicy");

    expect(findField(section, "SPNameQualifier")).toBe("https://affiliation.example.com");
  });

  it("builds RequestedAuthnContext section with class references in preference order", () => {
    const xml = `
      <samlp:AuthnRequest
        xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
        ID="_req1"
        Version="2.0"
        IssueInstant="2026-01-01T00:00:00Z">
        <samlp:RequestedAuthnContext Comparison="minimum">
          <saml:AuthnContextClassRef>urn:example:ac:classes:mfa</saml:AuthnContextClassRef>
          <saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef>
        </samlp:RequestedAuthnContext>
      </samlp:AuthnRequest>
    `;
    const result = buildAuthnRequestDetails(xml);
    const section = findSection(result?.sections, "RequestedAuthnContext");

    expect(section?.fields.map((f) => [f.name, f.value])).toEqual([
      ["Comparison", "minimum"],
      ["AuthnContextClassRef", "urn:example:ac:classes:mfa"],
      ["AuthnContextClassRef", "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport"],
    ]);
  });

  it("builds RequestedAuthnContext section with declaration references", () => {
    const xml = `
      <samlp:AuthnRequest
        xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
        ID="_req1"
        Version="2.0"
        IssueInstant="2026-01-01T00:00:00Z">
        <samlp:RequestedAuthnContext>
          <saml:AuthnContextDeclRef>https://sp.example.com/authn-decl</saml:AuthnContextDeclRef>
        </samlp:RequestedAuthnContext>
      </samlp:AuthnRequest>
    `;
    const result = buildAuthnRequestDetails(xml);
    const section = findSection(result?.sections, "RequestedAuthnContext");

    expect(section?.fields.map((f) => [f.name, f.value])).toEqual([
      ["AuthnContextDeclRef", "https://sp.example.com/authn-decl"],
    ]);
  });

  it("omits RequestedAuthnContext and AuthnRequest Signature sections when not present", () => {
    const result = buildAuthnRequestDetails(sampleAuthnRequestXml);

    expect(findSection(result?.sections, "RequestedAuthnContext")).toBeUndefined();
    expect(findSection(result?.sections, "AuthnRequest Signature")).toBeUndefined();
  });

  it("builds AuthnRequest Signature section with each PrefixList after its algorithm", () => {
    const xml = `
      <samlp:AuthnRequest
        xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
        ID="_req1"
        Version="2.0"
        IssueInstant="2026-01-01T00:00:00Z">
        <saml:Issuer>https://sp.example.com</saml:Issuer>
        <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
          <ds:SignedInfo>
            <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#">
              <ec:InclusiveNamespaces xmlns:ec="http://www.w3.org/2001/10/xml-exc-c14n#" PrefixList="saml"/>
            </ds:CanonicalizationMethod>
            <ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>
            <ds:Reference URI="#_req1">
              <ds:Transforms>
                <ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>
                <ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#">
                  <ec:InclusiveNamespaces xmlns:ec="http://www.w3.org/2001/10/xml-exc-c14n#" PrefixList="xs xsi"/>
                </ds:Transform>
              </ds:Transforms>
              <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
              <ds:DigestValue>c3ludGhldGljLWRpZ2VzdA==</ds:DigestValue>
            </ds:Reference>
          </ds:SignedInfo>
          <ds:SignatureValue>c3ludGhldGljLXNpZ25hdHVyZQ==</ds:SignatureValue>
        </ds:Signature>
      </samlp:AuthnRequest>
    `;
    const result = buildAuthnRequestDetails(xml);
    const section = findSection(result?.sections, "AuthnRequest Signature");

    expect(section?.fields.map((f) => [f.name, f.value])).toEqual([
      ["CanonicalizationMethod", "http://www.w3.org/2001/10/xml-exc-c14n#"],
      ["CanonicalizationMethod PrefixList", "saml"],
      ["SignatureMethod", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"],
      ["Reference URI", "#_req1"],
      ["Transform", "http://www.w3.org/2000/09/xmldsig#enveloped-signature"],
      ["Transform", "http://www.w3.org/2001/10/xml-exc-c14n#"],
      ["Transform PrefixList", "xs xsi"],
      ["DigestMethod", "http://www.w3.org/2001/04/xmlenc#sha256"],
      ["DigestValue", "c3ludGhldGljLWRpZ2VzdA=="],
      ["SignatureValue", "c3ludGhldGljLXNpZ25hdHVyZQ=="],
    ]);
  });
});

describe("buildResponseDetails", () => {
  it("returns undefined for invalid XML", () => {
    expect(buildResponseDetails("<not-a-response>")).toBeUndefined();
  });

  it("returns rawXml as-is", () => {
    const result = buildResponseDetails(sampleResponseXml);

    expect(result?.rawXml).toBe(sampleResponseXml);
  });

  it("builds Response section with expected fields", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "Response");

    expect(findField(section, "ID")).toBe("identifier_2");
    expect(findField(section, "Version")).toBe("2.0");
    expect(findField(section, "IssueInstant")).toBe("2004-12-05T09:22:05Z");
    expect(findField(section, "Destination")).toBe("https://sp.example.com/SAML2/SSO/POST");
    expect(findField(section, "InResponseTo")).toBe("identifier_1");
    expect(findField(section, "Issuer")).toBe("https://idp.example.org/SAML2");
  });

  it("shows the EncryptedAssertion count in the Response section", () => {
    const result = buildResponseDetails(encryptedResponseXml);
    const section = findSection(result?.sections, "Response");

    expect(findField(section, "EncryptedAssertion")).toBe("1");
  });

  it("omits the EncryptedAssertion field when the Response has none", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "Response");

    expect(findField(section, "EncryptedAssertion")).toBeUndefined();
  });

  it("builds Status section", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "Status");

    expect(findField(section, "StatusCode")).toBe("urn:oasis:names:tc:SAML:2.0:status:Success");
  });

  it("shows StatusMessage and StatusDetail rows when the Status has them", () => {
    const responseXml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
        ID="_r4" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Responder"/>
          <samlp:StatusMessage>User not found</samlp:StatusMessage>
          <samlp:StatusDetail><x:Foo xmlns:x="urn:example">bar</x:Foo></samlp:StatusDetail>
        </samlp:Status>
      </samlp:Response>
    `;

    const result = buildResponseDetails(responseXml);
    const section = findSection(result?.sections, "Status");

    expect(findField(section, "StatusMessage")).toBe("User not found");
    expect(findField(section, "StatusDetail")).toBe("Present (content not displayed)");
  });

  it("hides StatusMessage and StatusDetail rows when the Status lacks them", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "Status");

    expect(findField(section, "StatusMessage")).toBeUndefined();
    expect(findField(section, "StatusDetail")).toBeUndefined();
  });

  it("builds Subject section", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "Subject");

    expect(findField(section, "NameID")).toBe("3f7b3dcf-1674-4ecd-92c8-1544f346baf8");
    expect(findField(section, "NameID Format")).toBe(
      "urn:oasis:names:tc:SAML:2.0:nameid-format:transient",
    );
    expect(findField(section, "SubjectConfirmation Method")).toBe(
      "urn:oasis:names:tc:SAML:2.0:cm:bearer",
    );
    expect(findField(section, "SubjectConfirmationData InResponseTo")).toBe("identifier_1");
    expect(findField(section, "SubjectConfirmationData NotOnOrAfter")).toBe("2004-12-05T09:27:05Z");
    expect(findField(section, "SubjectConfirmationData Recipient")).toBe(
      "https://sp.example.com/SAML2/SSO/POST",
    );
  });

  it("builds Assertion section", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "Assertion");

    expect(findField(section, "ID")).toBe("identifier_3");
    expect(findField(section, "IssueInstant")).toBe("2004-12-05T09:22:05Z");
    expect(findField(section, "Version")).toBe("2.0");
    expect(findField(section, "Issuer")).toBe("https://idp.example.org/SAML2");
  });

  it("builds Assertion Signature section", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "Assertion Signature");

    expect(findField(section, "CanonicalizationMethod")).toBe(
      "http://www.w3.org/2001/10/xml-exc-c14n#",
    );
    expect(findField(section, "SignatureMethod")).toBe(
      "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    );
    expect(findField(section, "Reference URI")).toBe("#identifier_3");
    expect(section?.fields.filter((f) => f.name === "Transform")).toHaveLength(2);
    expect(findField(section, "DigestMethod")).toBe("http://www.w3.org/2001/04/xmlenc#sha256");
    expect(findField(section, "DigestValue")).toBe("J/IW/jR0Ofzqcg4l0kf2bLifCn5C8Aj5mlqV3ELsHeU=");
    expect(findField(section, "SignatureValue")).toContain("nlBSVEsK");
    expect(findField(section, "KeyName")).toBe("my-signing-key");
    expect(findField(section, "X509Certificate")).toContain("MIIDFTCC");
  });

  it("builds Conditions section", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "Conditions");

    expect(findField(section, "NotBefore")).toBe("2004-12-05T09:17:05Z");
    expect(findField(section, "NotOnOrAfter")).toBe("2004-12-05T09:27:05Z");
    expect(findField(section, "Audience")).toBe("https://sp.example.com/SAML2");
  });

  it("builds AuthnStatement section", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "AuthnStatement");

    expect(findField(section, "AuthnInstant")).toBe("2004-12-05T09:22:00Z");
    expect(findField(section, "SessionIndex")).toBe("identifier_3");
    expect(findField(section, "SessionNotOnOrAfter")).toBe("2004-12-05T17:22:05Z");
    expect(findField(section, "AuthnContextClassRef")).toBe(
      "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport",
    );
  });

  it("builds AttributeStatement section", () => {
    const result = buildResponseDetails(sampleResponseXml);
    const section = findSection(result?.sections, "AttributeStatement");

    expect(findField(section, "displayname")).toBe("Foo Bar");
    expect(findField(section, "emailaddress")).toBe("foo@example.com");
    expect(findField(section, "givenname")).toBe("Foo");
    expect(findField(section, "surname")).toBe("Bar");
  });

  it("shows the NameID qualifiers and the SubjectConfirmationData Address", () => {
    const result = buildResponseDetails(qualifiedResponseXml);
    const section = findSection(result?.sections, "Subject");

    expect(findField(section, "NameID NameQualifier")).toBe("https://idp.example.org");
    expect(findField(section, "NameID SPNameQualifier")).toBe("https://sp.example.com");
    expect(findField(section, "SubjectConfirmationData Address")).toBe("192.0.2.10");
  });

  it("shows AuthnContextDeclRef and every AuthenticatingAuthority in AuthnStatement section", () => {
    const result = buildResponseDetails(qualifiedResponseXml);
    const section = findSection(result?.sections, "AuthnStatement");

    expect(findField(section, "AuthnContextDeclRef")).toBe("https://idp.example.org/authn-decl");
    expect(
      section?.fields.filter((f) => f.name === "AuthenticatingAuthority").map((f) => f.value),
    ).toEqual(["https://upstream1.example.net", "https://upstream2.example.net"]);
  });

  it("shows the FriendlyName of an attribute in the description column", () => {
    const result = buildResponseDetails(qualifiedResponseXml);
    const section = findSection(result?.sections, "AttributeStatement");
    const field = section?.fields.find((f) => f.name === "urn:oid:0.9.2342.19200300.100.1.3");

    expect(field?.value).toBe("user@example.com");
    expect(field?.description).toBe("mail");
  });

  it("shows the PrefixList of the Response signature", () => {
    const result = buildResponseDetails(qualifiedResponseXml);
    const section = findSection(result?.sections, "Response Signature");

    expect(findField(section, "CanonicalizationMethod PrefixList")).toBe("#default samlp");
    expect(findField(section, "Transform PrefixList")).toBe("xs");
  });
});

describe("buildHttpMessageDetails", () => {
  const baseFields = {
    observedAt: "2026-01-01T00:00:00Z",
    fetchRequestId: "req-1",
    url: "https://example.com/path",
    method: "POST",
    headers: [{ name: "Content-Type", value: "text/html" }],
  };

  it("builds request details from an HTTP request", () => {
    const httpMessage = {
      ...baseFields,
      type: "Request",
      body: "request body",
    } as HttpMessage;

    const result = buildHttpMessageDetails(httpMessage);

    expect(result.kind).toBe("request");
    expect(result.headers).toEqual([{ name: "Content-Type", value: "text/html" }]);
    expect(result.body).toBe("request body");
    if (result.kind !== "request") return;
    expect(result.method).toBe("POST");
    expect(result.url).toBe("https://example.com/path");
  });

  it("builds response details from an HTTP response", () => {
    const httpMessage = {
      ...baseFields,
      type: "Response",
      statusCode: 200,
      body: "response body",
    } as HttpMessage;

    const result = buildHttpMessageDetails(httpMessage);

    expect(result.kind).toBe("response");
    expect(result.headers).toEqual([{ name: "Content-Type", value: "text/html" }]);
    expect(result.body).toBe("response body");
    if (result.kind !== "response") return;
    expect(result.statusCode).toBe(200);
    expect(result.statusText).toBe("OK");
    expect(result.requestMethod).toBe("POST");
    expect(result.requestUrl).toBe("https://example.com/path");
  });

  it("keeps the body undefined when it was not retrieved", () => {
    const httpMessage = {
      ...baseFields,
      type: "Response",
      statusCode: 302,
      body: undefined,
    } as HttpMessage;

    const result = buildHttpMessageDetails(httpMessage);

    expect(result.body).toBeUndefined();
  });

  it("maps statusCode to statusText", () => {
    const httpMessage = {
      ...baseFields,
      type: "Response",
      statusCode: 302,
      body: "",
    } as HttpMessage;

    const result = buildHttpMessageDetails(httpMessage);

    if (result.kind !== "response") return;
    expect(result.statusCode).toBe(302);
    expect(result.statusText).toBe("Found");
  });
});

//
// Test helpers
//

type Section = { title: string; fields: { name: string; value: string; description: string }[] };

function findSection(sections: Section[] | undefined, title: string): Section | undefined {
  return sections?.find((s) => s.title === title);
}

function findField(section: Section | undefined, name: string): string | undefined {
  return section?.fields.find((f) => f.name === name)?.value;
}
