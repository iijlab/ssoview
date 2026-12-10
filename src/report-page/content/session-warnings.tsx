/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type SsoFlowWarning } from "@/core/sso/sso-flow.ts";

const ssoFlowWarningDescriptions: Record<SsoFlowWarning, string> = {
  "Weak signature algorithm":
    "A signature in the SAML messages uses SHA-1, which is no longer considered secure.",
  "Recording ended early":
    "Recording stopped before this SSO flow finished, because the tab was closed, the debugger was detached, or another extension's frame was loaded in the tab.",
  "Some messages not recorded":
    "Some SAML messages that this SSO flow should include are missing from the recording.",
};

type SessionWarningsProps = {
  warnings: SsoFlowWarning[];
};

export function SessionWarnings({ warnings }: SessionWarningsProps) {
  if (warnings.length === 0) {
    return null;
  }

  return (
    <section className="mb-6">
      <h3 className="mb-4 text-2xl font-bold">Warnings</h3>
      <ul className="space-y-3 rounded-lg border border-amber-500/60 bg-amber-950/40 p-4">
        {warnings.map((warning) => (
          <li key={warning} className="flex items-start gap-3">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mt-0.5 size-5 shrink-0 text-amber-400"
            >
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            <div>
              <h4 className="font-bold text-amber-300">{warning}</h4>
              <p className="text-sm text-gray-400">{ssoFlowWarningDescriptions[warning]}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
