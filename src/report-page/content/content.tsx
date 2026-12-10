/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { type RefObject } from "react";
import { type SsoFlow } from "@/core/sso/sso-flow.ts";
import { type ContentSectionId, type HttpMessageRecord } from "@/report-page/common/types.ts";
import { buildHttpMessageSlots } from "@/report-page/common/utils.ts";
import { HttpDetails } from "./http-details.tsx";
import { SamlDetails } from "./saml-details.tsx";
import { SessionOverview } from "./session-overview.tsx";

type ContentProps = {
  httpMessageRecord: HttpMessageRecord;
  ssoFlow: SsoFlow;
  authnRequestXml?: string;
  responseXml?: string;
  sectionRefs: RefObject<Partial<Record<ContentSectionId, HTMLElement | null>>>;
};

export function Content({
  httpMessageRecord,
  ssoFlow,
  authnRequestXml,
  responseXml,
  sectionRefs,
}: ContentProps) {
  const setSectionRef = (sectionId: ContentSectionId) => {
    return (el: HTMLElement | null) => {
      if (el) {
        sectionRefs.current[sectionId] = el;
      }
    };
  };

  return (
    <div className="mx-4 mt-6 mb-4 space-y-8">
      <section ref={setSectionRef("session-summary")}>
        <SessionOverview
          ssoFlow={ssoFlow}
          authnRequestXml={authnRequestXml}
          responseXml={responseXml}
        />
      </section>
      {authnRequestXml && (
        <section ref={setSectionRef("saml-request")}>
          <SamlDetails kind="request" rawXml={authnRequestXml} />
        </section>
      )}
      {responseXml && (
        <section ref={setSectionRef("saml-response")}>
          <SamlDetails kind="response" rawXml={responseXml} />
        </section>
      )}
      {buildHttpMessageSlots(ssoFlow.initiator, httpMessageRecord).map(
        ({ type, sequenceNumber, httpMessage }) =>
          httpMessage && (
            <section key={httpMessage.id} ref={setSectionRef(`http-${type}`)}>
              <HttpDetails httpMessage={httpMessage} sequenceNumber={sequenceNumber} />
            </section>
          ),
      )}
    </div>
  );
}
