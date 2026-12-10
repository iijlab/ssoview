/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { XMLParser } from "fast-xml-parser";
import { isObject } from "@/shared/type-guard.ts";

const xmlDsigNamespace = "http://www.w3.org/2000/09/xmldsig#";

type Element = Record<string, unknown>;

// Namespace URIs by prefix, with "" for the default namespace
type Namespaces = ReadonlyMap<string, string>;

type ChildElement = {
  name: string;
  element: Element;
  namespaces: Namespaces;
};

/**
 * Extract the algorithms of every XML signature in an XML document.
 *
 * @param xml - An XML document, such as a SAML Response
 * @returns The `Algorithm` of the `SignatureMethod` and `DigestMethod` elements in the `SignedInfo` of every XML Signature `Signature`, or an Error when the XML cannot be parsed
 */
export function extractXmlSignatureAlgorithms(xml: string): string[] | Error {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    // Expand numeric character references such as &#35;, which processEntities leaves as is
    htmlEntities: true,
  });
  let document: unknown;
  try {
    document = parser.parse(xml);
  } catch (err) {
    return new Error("Failed to parse XML", { cause: err });
  }
  return isObject(document) ? collectAlgorithms(document, new Map()) : [];
}

function collectAlgorithms(parent: Element, namespaces: Namespaces): string[] {
  return getChildElements(parent, namespaces).flatMap((child) => [
    ...(isXmlDsigElement(child, "Signature") ? getSignedInfoAlgorithms(child) : []),
    ...collectAlgorithms(child.element, child.namespaces),
  ]);
}

// Only SignedInfo names the algorithms of the signature. A DigestMethod elsewhere, such as in
// the EncryptedKey of an EncryptedAssertion, belongs to XML Encryption.
function getSignedInfoAlgorithms(signature: ChildElement): string[] {
  return getXmlDsigChildElements(signature, "SignedInfo")
    .flatMap((signedInfo) => [
      ...getXmlDsigChildElements(signedInfo, "SignatureMethod"),
      ...getXmlDsigChildElements(signedInfo, "Reference").flatMap((reference) =>
        getXmlDsigChildElements(reference, "DigestMethod"),
      ),
    ])
    .map(({ element }) => element["@_Algorithm"])
    .filter((algorithm) => typeof algorithm === "string");
}

function getXmlDsigChildElements(parent: ChildElement, localName: string): ChildElement[] {
  return getChildElements(parent.element, parent.namespaces).filter((child) =>
    isXmlDsigElement(child, localName),
  );
}

function getChildElements(parent: Element, namespaces: Namespaces): ChildElement[] {
  return Object.entries(parent)
    .filter(([name]) => !name.startsWith("@_") && !name.startsWith("?") && name !== "#text")
    .flatMap(([name, value]) =>
      (Array.isArray(value) ? value : [value]).filter(isObject).map((element) => ({
        name,
        element,
        namespaces: declareNamespaces(namespaces, element),
      })),
    );
}

function declareNamespaces(namespaces: Namespaces, element: Element): Namespaces {
  const declarations = Object.entries(element).flatMap(([name, uri]) =>
    typeof uri !== "string"
      ? []
      : name === "@_xmlns"
        ? [["", uri] as const]
        : name.startsWith("@_xmlns:")
          ? [[name.slice("@_xmlns:".length), uri] as const]
          : [],
  );
  return declarations.length === 0 ? namespaces : new Map([...namespaces, ...declarations]);
}

function isXmlDsigElement({ name, namespaces }: ChildElement, localName: string): boolean {
  const separator = name.indexOf(":");
  const prefix = separator < 0 ? "" : name.slice(0, separator);
  return name.slice(separator + 1) === localName && namespaces.get(prefix) === xmlDsigNamespace;
}
