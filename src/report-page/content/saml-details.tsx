/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { buildAuthnRequestDetails, buildResponseDetails } from "./content-builders.ts";

export type SamlDetailsProps = {
  kind: "request" | "response";
  rawXml: string;
};

export function SamlDetails({ kind, rawXml }: SamlDetailsProps) {
  const samlMessageDetails =
    kind === "request" ? buildAuthnRequestDetails(rawXml) : buildResponseDetails(rawXml);
  if (!samlMessageDetails) {
    console.warn("Invalid SAML XML", { kind, rawXml });
    return null;
  }

  return (
    <section className="rounded-lg border border-gray-700 bg-gray-950 p-6">
      <h2 className="mb-6 text-3xl font-bold">
        {kind === "request" ? "SAML AuthnRequest" : "SAML Response"}
      </h2>

      {samlMessageDetails.sections.map((section, sectionIndex) => (
        <section key={sectionIndex} className="mb-6">
          {sectionIndex > 0 && (
            <h3 className="mb-2 text-lg font-semibold text-cyan-400">{section.title}</h3>
          )}
          <div className="overflow-hidden rounded-lg border border-gray-800 bg-gray-900">
            <table className="w-full border-collapse">
              <tbody>
                {section.fields.map((field, fieldIndex) => (
                  <tr
                    key={fieldIndex}
                    className={`even:bg-gray-800/80 ${
                      fieldIndex < section.fields.length - 1 ? "border-b border-gray-800" : ""
                    }`}
                  >
                    <td className="w-1/4 px-4 py-3 font-semibold text-gray-300">{field.name}</td>
                    <td className="w-1/2 px-4 py-3 font-mono wrap-anywhere">{field.value}</td>
                    <td className="w-1/4 px-4 py-3 text-sm text-gray-400 wrap-anywhere">
                      {field.description}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {/* XML Section */}
      <section>
        <h3 className="mb-4 text-2xl font-bold">XML</h3>
        <div className="overflow-auto rounded-lg border border-gray-800 bg-gray-900 p-4">
          <pre className="text-sm">
            <code>{formatXml(samlMessageDetails.rawXml)}</code>
          </pre>
        </div>
      </section>
    </section>
  );
}

// A CDATA section, a comment, a processing instruction, a declaration, a tag, or the text between them.
// Quoted attribute values may contain ">".
const XML_TOKEN =
  /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!(?:[^>"']|"[^"]*"|'[^']*')*>|<\/?[^\s<>/!?"'=]+(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</g;

type XmlTokenKind = "start-tag" | "end-tag" | "empty-element-tag" | "character-data" | "markup";

function getXmlTokenKind(token: string): XmlTokenKind {
  if (token.startsWith("<![CDATA[") || !token.startsWith("<") || token === "<") {
    return "character-data";
  } else if (token.startsWith("</")) {
    return "end-tag";
  } else if (/^<[^\s<>/!?"'=]/.test(token)) {
    return token.endsWith("/>") ? "empty-element-tag" : "start-tag";
  } else {
    return "markup";
  }
}

function skipCharacterData(tokens: string[], start: number): number {
  let end = start;
  while (end < tokens.length && getXmlTokenKind(tokens[end]!) === "character-data") {
    end++;
  }
  return end;
}

function formatXml(xml: string): string {
  const tokens = xml.match(XML_TOKEN) ?? [];
  const lines: string[] = [];
  let depth = 0;
  const indent = () => "  ".repeat(depth);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const kind = getXmlTokenKind(token);
    if (kind === "character-data") {
      const end = skipCharacterData(tokens, i + 1);
      const text = tokens.slice(i, end).join("");
      if (!/^[ \t\r\n]*$/.test(text)) {
        lines.push(indent() + text);
      }
      i = end - 1;
    } else if (kind === "start-tag") {
      const end = skipCharacterData(tokens, i + 1);
      if (end < tokens.length && getXmlTokenKind(tokens[end]!) === "end-tag") {
        lines.push(indent() + tokens.slice(i, end + 1).join(""));
        i = end;
      } else {
        lines.push(indent() + token);
        depth++;
      }
    } else if (kind === "end-tag") {
      depth = Math.max(0, depth - 1);
      lines.push(indent() + token);
    } else {
      lines.push(indent() + token);
    }
  }
  return lines.join("\n");
}
