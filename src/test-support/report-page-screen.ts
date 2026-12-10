/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type BoundFunctions, type queries } from "@testing-library/dom";

export type Scope = BoundFunctions<typeof queries>;

export function getRowValue(scope: Scope, label: string): string | null {
  const labelCell = scope.getByText(label, { selector: "td" });
  return labelCell.nextElementSibling?.textContent ?? null;
}

export function getArrowNumbers(sidebar: Scope): string[] {
  return sidebar.queryAllByText(/^[1-9]$/).map((el) => el.textContent ?? "");
}

export function getHttpDetailsNumbers(content: Scope): string[] {
  return content
    .queryAllByRole("heading", { level: 2, name: /HTTP (Request|Response)$/ })
    .map((el) => el.textContent?.match(/^\d+/)?.[0] ?? "");
}

export function getSessionResult(content: Scope): { status: string; description: string } {
  const heading = content.getByRole("heading", { level: 3, name: "Session Result" });
  const [status, description] = heading.nextElementSibling?.querySelectorAll("span") ?? [];
  return { status: status?.textContent ?? "", description: description?.textContent ?? "" };
}
