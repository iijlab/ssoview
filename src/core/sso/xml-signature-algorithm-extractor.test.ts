/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { extractXmlSignatureAlgorithms } from "@/core/sso/xml-signature-algorithm-extractor.ts";

const rsaSha1 = "http://www.w3.org/2000/09/xmldsig#rsa-sha1";
const rsaSha256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const sha1 = "http://www.w3.org/2000/09/xmldsig#sha1";
const sha256 = "http://www.w3.org/2001/04/xmlenc#sha256";

function makeSignatureXml(signatureMethod: string, digestMethods: string[]): string {
  return `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
    <ds:SignedInfo>
      <ds:SignatureMethod Algorithm="${signatureMethod}"/>
      ${digestMethods
        .map((d) => `<ds:Reference URI="#id"><ds:DigestMethod Algorithm="${d}"/></ds:Reference>`)
        .join("")}
    </ds:SignedInfo>
  </ds:Signature>`;
}

describe("extractXmlSignatureAlgorithms", () => {
  it("extracts the signature and digest algorithms of every signature", () => {
    const xml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol">
      ${makeSignatureXml(rsaSha256, [sha256])}
      <saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
        ${makeSignatureXml(rsaSha1, [sha1, sha256])}
      </saml:Assertion>
    </samlp:Response>`;

    expect(extractXmlSignatureAlgorithms(xml)).toEqual([rsaSha256, sha256, rsaSha1, sha1, sha256]);
  });

  it("ignores a digest outside the SignedInfo of a signature", () => {
    const xml = `<saml:EncryptedAssertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
      <xenc:EncryptedKey xmlns:xenc="http://www.w3.org/2001/04/xmlenc#">
        <xenc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#rsa-oaep-mgf1p">
          <ds:DigestMethod xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Algorithm="${sha1}"/>
        </xenc:EncryptionMethod>
      </xenc:EncryptedKey>
    </saml:EncryptedAssertion>`;

    expect(extractXmlSignatureAlgorithms(xml)).toEqual([]);
  });

  it("reads a signature in the default namespace", () => {
    const xml = makeSignatureXml(rsaSha1, [sha1])
      .replaceAll("ds:", "")
      .replace("xmlns:ds", "xmlns");

    expect(extractXmlSignatureAlgorithms(xml)).toEqual([rsaSha1, sha1]);
  });

  it("ignores elements of the same names in another namespace", () => {
    const xml = `<saml:AttributeValue xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:ds="urn:example:not-xmldsig">
      <ds:Signature><ds:SignedInfo>
        <ds:SignatureMethod Algorithm="${rsaSha1}"/>
        <ds:Reference><ds:DigestMethod Algorithm="${sha1}"/></ds:Reference>
      </ds:SignedInfo></ds:Signature>
    </saml:AttributeValue>`;

    expect(extractXmlSignatureAlgorithms(xml)).toEqual([]);
  });

  it("extracts the algorithms of a signature inside another signature", () => {
    const xml = makeSignatureXml(rsaSha256, [sha256]).replace(
      "</ds:Signature>",
      `<ds:Object>${makeSignatureXml(rsaSha1, [sha1])}</ds:Object></ds:Signature>`,
    );

    expect(extractXmlSignatureAlgorithms(xml)).toEqual([rsaSha256, sha256, rsaSha1, sha1]);
  });

  it("expands character references in an algorithm", () => {
    const xml = makeSignatureXml("http://www.w3.org/2000/09/xmldsig&#35;rsa-sha1", [
      "http://www.w3.org/2000/09/xmldsig&#x23;sha1",
    ]);

    expect(extractXmlSignatureAlgorithms(xml)).toEqual([rsaSha1, sha1]);
  });

  it("returns an Error for an XML document that cannot be parsed", () => {
    expect(extractXmlSignatureAlgorithms("<a")).toBeInstanceOf(Error);
  });
});
