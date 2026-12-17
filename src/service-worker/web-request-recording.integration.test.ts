/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { Base64 } from "js-base64";
import { describe, expect, it, vi } from "vitest";
import type { WebRequestInput } from "@/test-support/fake-chrome.ts";
import {
  drainTracingControl,
  installServiceWorkerEnvironment,
} from "@/test-support/service-worker-environment.ts";
import {
  buildScenario,
  emitAndWaitForContinuation,
  makeAuthnRequestXml,
  makeIdpUrl,
  makeResponseXml,
  requestEvent,
} from "@/test-support/service-worker-scenario.ts";

declare function setImmediate(callback: () => void): unknown;

const parentTabId = 1;
const childTabId = 2;
const otherChildTabId = 3;
const grandchildTabId = 4;
const untracedTabId = 5;

const spResourceUrl = "https://sp.example.com/resource";
const acsUrl = "https://sp.example.com/acs";
const html = { name: "Content-Type", value: "text/html" };
const formContentType = { name: "Content-Type", value: "application/x-www-form-urlencoded" };
const requestHeaders = [
  { name: "Host", value: "sp.example.com" },
  { name: "Cookie", value: "session=abc" },
];

async function setUpServiceWorker() {
  const environment = installServiceWorkerEnvironment();
  const { fake } = environment;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});

  async function loadServiceWorker() {
    vi.resetModules();
    await import("@/service-worker/index.ts");
  }
  await loadServiceWorker();
  const { startMonitoring, stopMonitoring } = await import("@/common/rpc.ts");
  const { getSessionSummaries } = await import("@/common/services/session-manager.ts");
  const { getSessionData, loadFlowData } = await import("@/report-page/app-builders.ts");

  // What the side panel lists, and for each SSO flow what the report page reads.
  async function flows() {
    const summaries = await getSessionSummaries(parentTabId);
    if (summaries instanceof Error) throw summaries;
    const flows = [];
    for (const { sessionId } of summaries) {
      const flowData = await loadFlowData(sessionId);
      if (flowData instanceof Error) throw flowData;
      const sessionData = await getSessionData(sessionId);
      if (sessionData instanceof Error) throw sessionData;
      flows.push({ flowData, sessionData });
    }
    return flows;
  }

  // The HTTP messages stay in the storage until the flow they belong to is known, and no screen
  // reads them before that.
  async function httpMessageKeys() {
    return (await fake.chrome.storage.session.getKeys()).filter(
      (key) => JSON.parse(key).kind === "http",
    );
  }

  async function startTracing() {
    expect(await startMonitoring(parentTabId)).toBeUndefined();
  }

  async function openTab(tabId: number, openerTabId?: number) {
    fake.openTab(tabId, openerTabId);
    await drainTracingControl();
  }

  async function restartServiceWorker() {
    fake.dropListeners();
    await loadServiceWorker();
  }

  return {
    fake,
    takeWarnings: environment.takeWarnings,
    startMonitoring,
    stopMonitoring,
    startTracing,
    openTab,
    drain: drainTracingControl,
    flows,
    httpMessageKeys,
    restartServiceWorker,
  };
}

type ServiceWorker = Awaited<ReturnType<typeof setUpServiceWorker>>;

type Flow = Awaited<ReturnType<ServiceWorker["flows"]>>[number];

type Hop = Omit<WebRequestInput, "tabId"> & { tabId?: number };

// What Chrome sends for one URL of a request: the request, then its headers, then the response.
// A hop that a redirect answers has a redirectUrl, and the last hop of a request has none.
function webRequest(sw: ServiceWorker, hop: Hop) {
  const input = { tabId: childTabId, ...hop };
  return {
    beforeRequest: () => sw.fake.emitWebRequest("onBeforeRequest", input),
    sendHeaders: () => sw.fake.emitWebRequest("onSendHeaders", input),
    respond: () => {
      if (input.redirectUrl !== undefined) {
        sw.fake.emitWebRequest("onBeforeRedirect", input);
        return;
      }
      sw.fake.emitWebRequest("onResponseStarted", input);
      sw.fake.emitNetworkEvent(input.tabId, "Network.responseReceived", {
        requestId: "LOADER",
        loaderId: "LOADER",
        type: "Document",
        response: { url: input.url },
      });
    },
    fail: () => sw.fake.emitWebRequest("onErrorOccurred", { ...input, error: "net::ERR_FAILED" }),
    all() {
      this.beforeRequest();
      this.sendHeaders();
      this.respond();
    },
  };
}

async function loadScenario(sw: ServiceWorker) {
  const scenario = await buildScenario();
  for (const [requestId, body] of scenario.responseBodies) {
    sw.fake.responseBodies.set(requestId, body);
  }
  return scenario;
}

async function authnRequestUrl(authnId: string) {
  return await makeIdpUrl(makeAuthnRequestXml(authnId));
}

// The SP redirects to the IdP with an AuthnRequest, and the IdP answers with its page. Both are
// requests of one navigation, so they have the same requestId.
async function redirectToIdp(
  sw: ServiceWorker,
  {
    requestId,
    authnId,
    tabId = childTabId,
  }: { requestId: string; authnId: string; tabId?: number },
) {
  const idpUrl = await authnRequestUrl(authnId);
  webRequest(sw, {
    requestId,
    tabId,
    url: `${spResourceUrl}#top`,
    requestHeaders,
    statusCode: 302,
    responseHeaders: [{ name: "Location", value: idpUrl }],
    redirectUrl: idpUrl,
  }).all();
  webRequest(sw, {
    requestId,
    tabId,
    url: idpUrl,
    requestHeaders,
    statusCode: 200,
    responseHeaders: [html],
  }).all();
}

function recordedMessages(flow: Flow) {
  return flow.flowData.httpMessages.map((message) => ({
    type: message.type,
    url: message.url,
    capturedBy: message.capturedBy,
    body: message.body,
    ...(message.type === "Response" ? { statusCode: message.statusCode } : {}),
  }));
}

// A request that carries a SAML message takes real time to record, so a check that something was
// recorded waits until it is.
async function waitForFlows(sw: ServiceWorker, check: (flows: Flow[]) => void) {
  await vi.waitFor(async () => check(await sw.flows()), { interval: 1 });
}

function isSentinel(flow: Flow) {
  return flow.sessionData.authnRequestXml === makeAuthnRequestXml("sentinel");
}

async function waitForWebRequestRecordings() {
  const { getWebRequestRecording } = await import("@/service-worker/web-request-interceptor.ts");
  for (const tabId of [-1, parentTabId, childTabId, grandchildTabId, untracedTabId]) {
    await getWebRequestRecording(tabId);
  }
}

// This is how a test shows that something was not recorded. The sentinel's tab must be open as a
// child tab and the tracing must be going.
async function recordSentinel(sw: ServiceWorker) {
  await waitForWebRequestRecordings();
  await redirectToIdp(sw, { requestId: "sentinel", authnId: "sentinel", tabId: otherChildTabId });
  await waitForFlows(sw, (flows) => expect(flows.some(isSentinel)).toBe(true));
}

async function expectOnlySentinelRecorded(sw: ServiceWorker) {
  await recordSentinel(sw);
  expect((await sw.flows()).map(isSentinel)).toEqual([true]);
}

async function holdTracingControl() {
  const { runTracingControl } = await import("@/service-worker/tracing-control-serializer.ts");
  const gate = Promise.withResolvers<void>();
  const held = runTracingControl(() => gate.promise);
  return { release: () => gate.resolve(), held };
}

const spInitiatedSamlLogTypes = [
  "UnauthenticatedResourceRequest",
  "IncomingSamlAuthnRequest",
  "OutgoingSamlAuthnRequest",
  "IncomingSamlResponse",
  "OutgoingSamlResponse",
  "AuthenticatedResourceResponse",
];

describe("a child tab whose first navigation Fetch could not pause", () => {
  it("records the redirect to the IdP and the IdP's page, and the POST that Fetch paused later", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    const idpUrl = await authnRequestUrl("authn-1");

    await redirectToIdp(sw, { requestId: "w1", authnId: "authn-1" });
    // SSOView has attached by the time the IdP's page posts the Response, so Fetch pauses it.
    const samlResponse = Base64.encode(makeResponseXml("authn-1", "response-1"));
    const postBody = new URLSearchParams({ SAMLResponse: samlResponse }).toString();
    const post = requestEvent("fetch-acs", acsUrl, postBody);
    const acsPost = webRequest(sw, {
      requestId: "w2",
      method: "POST",
      url: acsUrl,
      requestBody: { formData: { SAMLResponse: [samlResponse] } },
      requestHeaders: [formContentType],
      statusCode: 200,
      responseHeaders: [html],
    });
    acsPost.beforeRequest();
    await emitAndWaitForContinuation(sw.fake, post, childTabId);
    acsPost.sendHeaders();
    sw.fake.responseBodies.set("fetch-acs", {
      body: "<html>Signed in</html>",
      base64Encoded: false,
    });
    await emitAndWaitForContinuation(
      sw.fake,
      {
        ...post,
        responseStatusCode: 200,
        responseHeaders: [html],
      },
      childTabId,
    );
    acsPost.respond();

    await waitForFlows(sw, (flows) => {
      expect(flows).toHaveLength(1);
      const [flow] = flows;
      expect(flow!.flowData.samlLogs.map((log) => log.type)).toEqual([
        "UnauthenticatedResourceRequest",
        "IncomingSamlAuthnRequest",
        "OutgoingSamlAuthnRequest",
        "OutgoingSamlResponse",
        "AuthenticatedResourceResponse",
      ]);
      expect(recordedMessages(flow!)).toEqual([
        { type: "Request", url: spResourceUrl, capturedBy: "WebRequest", body: "" },
        {
          type: "Response",
          url: spResourceUrl,
          capturedBy: "WebRequest",
          body: undefined,
          statusCode: 302,
        },
        { type: "Request", url: idpUrl, capturedBy: "WebRequest", body: "" },
        {
          type: "Response",
          url: idpUrl,
          capturedBy: "WebRequest",
          body: undefined,
          statusCode: 200,
        },
        { type: "Request", url: acsUrl, capturedBy: "Fetch", body: postBody },
        {
          type: "Response",
          url: acsUrl,
          capturedBy: "Fetch",
          body: "<html>Signed in</html>",
          statusCode: 200,
        },
      ]);
    });
  });

  it("shows the headers that webRequest recorded, cookies included", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);

    const idpUrl = await authnRequestUrl("authn-1");
    const responseHeaders = [
      { name: "Location", value: idpUrl },
      { name: "Set-Cookie", value: "session=def" },
    ];

    webRequest(sw, {
      requestId: "w1",
      url: spResourceUrl,
      requestHeaders,
      statusCode: 302,
      responseHeaders,
      redirectUrl: idpUrl,
    }).all();
    webRequest(sw, {
      requestId: "w1",
      url: idpUrl,
      requestHeaders,
      statusCode: 200,
      responseHeaders: [html, { name: "Set-Cookie", value: "idp=ghi" }],
    }).all();

    await waitForFlows(sw, ([flow]) => {
      expect(flow!.flowData.httpMessages.map((message) => message.headers)).toEqual([
        requestHeaders,
        responseHeaders,
        requestHeaders,
        [html, { name: "Set-Cookie", value: "idp=ghi" }],
      ]);
    });
  });

  it("is filled in by webRequest when the predicted attach of a window.open child failed", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    // The opener is set, but the predicted attach did not reach the tab before its first request.
    sw.fake.createTab(childTabId, parentTabId);
    await sw.openTab(childTabId, parentTabId);

    await redirectToIdp(sw, { requestId: "w1", authnId: "authn-1" });

    await waitForFlows(sw, (flows) => {
      expect(flows).toHaveLength(1);
      expect(flows[0]!.flowData.samlLogs.map((log) => log.type)).toEqual([
        "UnauthenticatedResourceRequest",
        "IncomingSamlAuthnRequest",
        "OutgoingSamlAuthnRequest",
      ]);
      expect(recordedMessages(flows[0]!).map((message) => message.capturedBy)).toEqual(
        Array(4).fill("WebRequest"),
      );
    });
  });

  it("records an IdP-initiated POST of a SAML Response, with the form as a URL-encoded body", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    const samlResponse = Base64.encode(
      '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="response-1">' +
        '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>' +
        "</samlp:Response>",
    );

    webRequest(sw, {
      requestId: "w1",
      method: "POST",
      url: acsUrl,
      requestBody: { formData: { SAMLResponse: [samlResponse], RelayState: ["a b"] } },
      requestHeaders: [formContentType],
      statusCode: 200,
      responseHeaders: [html],
    }).all();

    await waitForFlows(sw, (flows) => {
      expect(flows).toHaveLength(1);
      expect(flows[0]!.flowData.samlLogs.map((log) => log.type)).toEqual([
        "OutgoingSamlResponse",
        "AuthenticatedResourceResponse",
      ]);
      expect(recordedMessages(flows[0]!)).toEqual([
        {
          type: "Request",
          url: acsUrl,
          capturedBy: "WebRequest",
          body: new URLSearchParams({ SAMLResponse: samlResponse, RelayState: "a b" }).toString(),
        },
        {
          type: "Response",
          url: acsUrl,
          capturedBy: "WebRequest",
          body: undefined,
          statusCode: 200,
        },
      ]);
    });
  });

  it("records a SAML Response once when Chrome redirects the form to HTTPS before sending it", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    const samlResponse = Base64.encode(makeResponseXml("authn-1", "response-1"));
    const submission = {
      requestId: "w1",
      method: "POST",
      requestBody: { formData: { SAMLResponse: [samlResponse] } },
    };

    // Chrome answers by itself, so the request headers never come.
    const internalRedirect = webRequest(sw, {
      ...submission,
      url: acsUrl.replace("https:", "http:"),
      statusCode: 307,
      responseHeaders: [{ name: "Location", value: acsUrl }],
      redirectUrl: acsUrl,
    });
    internalRedirect.beforeRequest();
    internalRedirect.respond();
    webRequest(sw, {
      ...submission,
      url: acsUrl,
      requestHeaders: [formContentType],
      statusCode: 200,
      responseHeaders: [html],
    }).all();

    await waitForFlows(sw, (flows) =>
      expect(flows.flatMap(recordedMessages).map(({ type, url }) => ({ type, url }))).toEqual([
        { type: "Request", url: acsUrl },
        { type: "Response", url: acsUrl },
      ]),
    );
  });

  it("records a request once when onSendHeaders comes again, as it does after an authentication", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);

    const request = webRequest(sw, {
      requestId: "w1",
      url: await authnRequestUrl("authn-1"),
      requestHeaders,
      statusCode: 200,
    });
    request.beforeRequest();
    request.sendHeaders();
    request.sendHeaders();
    request.respond();
    await recordSentinel(sw);

    const flows = (await sw.flows()).filter((flow) => !isSentinel(flow));
    expect(flows.map((flow) => recordedMessages(flow).map((message) => message.type))).toEqual([
      ["Request", "Response"],
    ]);
  });

  it("does not record a request that failed before it was sent", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);

    const request = webRequest(sw, { requestId: "w1", url: await authnRequestUrl("lost") });
    request.beforeRequest();
    request.fail();

    await expectOnlySentinelRecorded(sw);
  });

  it("keeps a request that was recorded when it fails afterwards", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);

    const request = webRequest(sw, {
      requestId: "w1",
      url: await authnRequestUrl("sent"),
      requestHeaders,
    });
    request.beforeRequest();
    request.sendHeaders();
    request.fail();
    await recordSentinel(sw);

    const flows = (await sw.flows()).filter((flow) => !isSentinel(flow));
    expect(flows.map(recordedMessages)).toEqual([
      [expect.objectContaining({ type: "Request", capturedBy: "WebRequest" })],
    ]);
  });
});

describe("a request that Fetch paused", () => {
  // For a request that Fetch pauses, Chrome sends onBeforeRequest, then pauses it, then sends
  // onSendHeaders. The URL of the webRequest events has the fragment, and Fetch's has not.
  async function runPausedFlow(sw: ServiceWorker) {
    const { events, postBody } = await loadScenario(sw);
    const [resource, resourceRedirect, login, loginResponse, assertion, assertionResponse] = events;
    const loginUrl = login!.request.url;
    const hops: [Hop, Protocol.Fetch.RequestPausedEvent, Protocol.Fetch.RequestPausedEvent][] = [
      [
        {
          requestId: "w1",
          url: `${spResourceUrl}#top`,
          requestHeaders,
          statusCode: 302,
          redirectUrl: loginUrl,
          responseHeaders: [{ name: "Location", value: loginUrl }],
        },
        resource!,
        resourceRedirect!,
      ],
      [
        {
          requestId: "w1",
          url: loginUrl,
          requestHeaders,
          statusCode: 200,
          responseHeaders: [html],
        },
        login!,
        loginResponse!,
      ],
      [
        {
          requestId: "w2",
          method: "POST",
          url: acsUrl,
          requestBody: {
            formData: Object.fromEntries(
              Array.from(new URLSearchParams(postBody), ([name, value]) => [name, [value]]),
            ),
          },
          requestHeaders: [formContentType],
          statusCode: 200,
          responseHeaders: [html],
        },
        assertion!,
        assertionResponse!,
      ],
    ];
    for (const [hop, request, response] of hops) {
      const wr = webRequest(sw, hop);
      wr.beforeRequest();
      await emitAndWaitForContinuation(sw.fake, request, childTabId);
      wr.sendHeaders();
      await emitAndWaitForContinuation(sw.fake, response, childTabId);
      wr.respond();
    }
  }

  it("is recorded once, by Fetch, when SSOView attached to the child tab before its first request", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    sw.fake.createTab(childTabId, parentTabId);
    await sw.fake.attachAsPredicted(childTabId);
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);

    await runPausedFlow(sw);
    await recordSentinel(sw);

    const flows = (await sw.flows()).filter((flow) => !isSentinel(flow));
    expect(flows).toHaveLength(1);
    const [flow] = flows;
    expect(flow!.flowData.samlLogs.map((log) => log.type)).toEqual(spInitiatedSamlLogTypes);
    const messages = recordedMessages(flow!);
    expect(messages.map((message) => message.capturedBy)).toEqual(Array(6).fill("Fetch"));
    expect(messages.map((message) => message.url)).toEqual([
      spResourceUrl,
      spResourceUrl,
      expect.stringContaining("https://idp.example.com/sso?"),
      expect.stringContaining("https://idp.example.com/sso?"),
      acsUrl,
      acsUrl,
    ]);
  });

  it("is recorded by Fetch, and the hop before it by webRequest, in one navigation", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);
    const { events } = await loadScenario(sw);
    const [, , login, loginResponse] = events;
    const loginUrl = login!.request.url;

    // The first hop was sent before SSOView attached, so Fetch did not pause it.
    webRequest(sw, {
      requestId: "w1",
      url: spResourceUrl,
      requestHeaders,
      statusCode: 302,
      redirectUrl: loginUrl,
      responseHeaders: [{ name: "Location", value: loginUrl }],
    }).all();
    const loginHop = webRequest(sw, {
      requestId: "w1",
      url: loginUrl,
      requestHeaders,
      statusCode: 200,
      responseHeaders: [html],
    });
    loginHop.beforeRequest();
    await emitAndWaitForContinuation(sw.fake, login!, childTabId);
    loginHop.sendHeaders();
    await emitAndWaitForContinuation(sw.fake, loginResponse!, childTabId);
    loginHop.respond();
    await recordSentinel(sw);

    const flows = (await sw.flows()).filter((flow) => !isSentinel(flow));
    expect(
      flows.map((flow) => recordedMessages(flow).map((message) => message.capturedBy)),
    ).toEqual([["WebRequest", "WebRequest", "Fetch", "Fetch"]]);
  });
});

describe("a request that Fetch did not pause, while Fetch pauses another", () => {
  it.each([
    { name: "in another tab", tabId: parentTabId, url: undefined, body: undefined },
    { name: "with another URL", tabId: childTabId, url: spResourceUrl, body: undefined },
    { name: "with another method", tabId: childTabId, url: undefined, body: "a=1" },
  ])("is recorded by webRequest when the paused one is $name", async ({ tabId, url, body }) => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    const idpUrl = await authnRequestUrl("authn-1");
    const request = webRequest(sw, {
      requestId: "w1",
      url: idpUrl,
      requestHeaders,
      statusCode: 200,
      responseHeaders: [html],
    });

    request.beforeRequest();
    await emitAndWaitForContinuation(sw.fake, requestEvent("f1", url ?? idpUrl, body), tabId);
    request.sendHeaders();
    request.respond();

    await waitForFlows(sw, (flows) =>
      expect(
        flows
          .flatMap((flow) => recordedMessages(flow))
          .filter((message) => message.capturedBy === "WebRequest"),
      ).toHaveLength(2),
    );
  });

  it("is recorded by webRequest when the paused one is a later request of the same tab, method and URL", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);
    const idpUrl = await authnRequestUrl("authn-1");
    const earlier = webRequest(sw, { requestId: "w1", url: idpUrl, requestHeaders });
    const later = webRequest(sw, {
      requestId: "w2",
      url: idpUrl,
      requestHeaders: [{ name: "Cache-Control", value: "max-age=0" }],
    });

    earlier.beforeRequest();
    later.beforeRequest();
    await emitAndWaitForContinuation(sw.fake, requestEvent("f1", idpUrl), childTabId);
    earlier.sendHeaders();
    earlier.fail();
    later.sendHeaders();
    await recordSentinel(sw);

    const messages = (await sw.flows())
      .filter((flow) => !isSentinel(flow))
      .flatMap((flow) => flow.flowData.httpMessages);
    expect(messages.map(({ capturedBy, headers }) => ({ capturedBy, headers }))).toEqual([
      { capturedBy: "Fetch", headers: [] },
      { capturedBy: "WebRequest", headers: requestHeaders },
    ]);
  });
});

describe("a tab that webRequest does not record", () => {
  it("is the parent tab", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(otherChildTabId, parentTabId);

    await redirectToIdp(sw, { requestId: "w1", authnId: "parent", tabId: parentTabId });

    await expectOnlySentinelRecorded(sw);
  });

  it("is a tab that the parent tab opened before the tracing started", async () => {
    const sw = await setUpServiceWorker();
    sw.fake.createTab(untracedTabId, parentTabId);
    await sw.startTracing();
    await sw.openTab(otherChildTabId, parentTabId);

    await redirectToIdp(sw, { requestId: "w1", authnId: "before", tabId: untracedTabId });

    await expectOnlySentinelRecorded(sw);
  });

  it("is a tab that another tab opened", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(otherChildTabId, parentTabId);
    await sw.openTab(untracedTabId, 99);

    await redirectToIdp(sw, { requestId: "w1", authnId: "other", tabId: untracedTabId });

    await expectOnlySentinelRecorded(sw);
  });

  it("is a grandchild tab", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);
    await sw.openTab(grandchildTabId, childTabId);

    await redirectToIdp(sw, { requestId: "w1", authnId: "grandchild", tabId: grandchildTabId });

    await expectOnlySentinelRecorded(sw);
  });

  it("is a child tab whose tracing ended", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);
    sw.fake.detachWithTabOpen(childTabId);
    await sw.drain();

    await redirectToIdp(sw, { requestId: "w1", authnId: "ended", tabId: childTabId });

    await expectOnlySentinelRecorded(sw);
  });

  it("is a child tab whose tracing ended although its stop could not be saved", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);
    const { set } = sw.fake.chrome.storage.session;
    const setAsUsual = set.getMockImplementation()!;
    const cause = new Error("The storage is full");
    set.mockImplementation(async (items) => {
      if (JSON.stringify(items).includes('"TabTracingStopped"')) {
        throw cause;
      }
      await setAsUsual(items);
    });

    sw.fake.detachWithTabOpen(childTabId);
    await sw.drain();
    expect(sw.takeWarnings()).toEqual([
      [
        "Failed to save the tab tracing stopped event:",
        { error: expect.objectContaining({ cause }) },
      ],
    ]);
    await redirectToIdp(sw, { requestId: "w1", authnId: "ended" });

    await expectOnlySentinelRecorded(sw);
  });

  it("is a tab whose response arrives with no onSendHeaders before it", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(otherChildTabId, parentTabId);

    const request = webRequest(sw, {
      requestId: "w1",
      tabId: untracedTabId,
      url: await authnRequestUrl("untraced"),
      statusCode: 200,
    });
    request.beforeRequest();
    request.respond();

    await expectOnlySentinelRecorded(sw);
  });

  it("is a prerendered page", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);

    webRequest(sw, {
      requestId: "w1",
      url: await authnRequestUrl("prerender"),
      documentLifecycle: "prerender",
      requestHeaders,
      statusCode: 200,
    }).all();

    await expectOnlySentinelRecorded(sw);
  });

  it("is a frame in the page", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);

    webRequest(sw, {
      requestId: "w1",
      type: "sub_frame",
      url: await authnRequestUrl("frame"),
      requestHeaders,
      statusCode: 200,
    }).all();

    await expectOnlySentinelRecorded(sw);
  });

  it("is a request that no tab sent", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(otherChildTabId, parentTabId);

    webRequest(sw, {
      requestId: "w1",
      tabId: -1,
      url: await authnRequestUrl("no-tab"),
      requestHeaders,
      statusCode: 200,
    }).all();

    await expectOnlySentinelRecorded(sw);
  });

  it("is any tab once the tracing stopped", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    expect(await sw.stopMonitoring(parentTabId)).toBeUndefined();

    await redirectToIdp(sw, { requestId: "w1", authnId: "after-stop" });
    await sw.drain();

    expect(await sw.flows()).toEqual([]);
    expect(await sw.httpMessageKeys()).toEqual([]);
  });

  it("is a child tab whose request was handled after the tracing stopped", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);

    // The stop is queued in the tracing control first, so the request is handled after it.
    const stopping = sw.stopMonitoring(parentTabId);
    await redirectToIdp(sw, { requestId: "w1", authnId: "racing" });
    expect(await stopping).toBeUndefined();
    await sw.drain();

    expect(await sw.flows()).toEqual([]);
    expect(await sw.httpMessageKeys()).toEqual([]);
  });
});

describe("a response that arrives after the request was recorded", () => {
  it("is not recorded when the stop came before it", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    const request = webRequest(sw, {
      requestId: "w1",
      url: await authnRequestUrl("authn-1"),
      requestHeaders,
      statusCode: 200,
      responseHeaders: [html],
    });
    request.beforeRequest();
    request.sendHeaders();
    await waitForFlows(sw, (flows) => expect(flows).toHaveLength(1));

    const { release } = await holdTracingControl();
    const stopping = sw.stopMonitoring(parentTabId);
    request.respond();
    release();
    expect(await stopping).toBeUndefined();
    await sw.drain();

    expect((await sw.flows()).map((flow) => recordedMessages(flow).map((m) => m.type))).toEqual([
      ["Request"],
    ]);
    expect(await sw.httpMessageKeys()).toHaveLength(1);
  });

  it("is not recorded when the tracing of its child tab ended before it", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);
    const request = webRequest(sw, {
      requestId: "w1",
      url: await authnRequestUrl("authn-1"),
      requestHeaders,
      statusCode: 200,
      responseHeaders: [html],
    });
    request.beforeRequest();
    request.sendHeaders();
    await waitForFlows(sw, (flows) => expect(flows).toHaveLength(1));

    sw.fake.detachWithTabOpen(childTabId);
    await sw.drain();
    request.respond();
    await recordSentinel(sw);

    const flows = (await sw.flows()).filter((flow) => !isSentinel(flow));
    expect(flows.map((flow) => recordedMessages(flow).map((message) => message.type))).toEqual([
      ["Request"],
    ]);
  });
});

describe("a navigation of the parent tab while the tracing starts", () => {
  it("goes on although Chrome holds Page.enable until it ends", async () => {
    const sw = await setUpServiceWorker();
    const { sendCommand } = sw.fake.chrome.debugger;
    const sendCommandAsUsual = sendCommand.getMockImplementation()!;
    const pageEnableSent = Promise.withResolvers<void>();
    const navigationContinued = Promise.withResolvers<void>();
    sendCommand.mockImplementation(async (target, method, params) => {
      if (method === "Page.enable") {
        pageEnableSent.resolve();
        await navigationContinued.promise;
      } else if (method === "Fetch.continueRequest") {
        navigationContinued.resolve();
      }
      return await sendCommandAsUsual(target, method, params);
    });

    const starting = sw.startMonitoring(parentTabId);
    await pageEnableSent.promise;
    expect(sw.fake.webRequestListenerCount()).toBeGreaterThan(0);
    // The first navigation was sent before Fetch was enabled, and the second one is paused.
    const first = webRequest(sw, {
      requestId: "w1",
      tabId: parentTabId,
      url: spResourceUrl,
      requestHeaders,
    });
    first.beforeRequest();
    first.sendHeaders();
    await emitAndWaitForContinuation(sw.fake, requestEvent("f1", acsUrl), parentTabId);

    expect(await starting).toBeUndefined();
  });
});

describe("a Fetch message that arrives while webRequest recording is queued", () => {
  it("is recorded after the webRequest messages that arrived before it", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    const { events } = await loadScenario(sw);
    const [, , login, loginResponse] = events;
    const loginUrl = login!.request.url;

    // The tracing control is busy, so the recording of the first hop is queued. The request to
    // the IdP is paused by Fetch, which does not wait for the tracing control.
    const { release } = await holdTracingControl();
    webRequest(sw, {
      requestId: "w1",
      url: spResourceUrl,
      requestHeaders,
      statusCode: 302,
      redirectUrl: loginUrl,
      responseHeaders: [{ name: "Location", value: loginUrl }],
    }).all();
    const loginHop = webRequest(sw, {
      requestId: "w1",
      url: loginUrl,
      requestHeaders,
      statusCode: 200,
      responseHeaders: [html],
    });
    loginHop.beforeRequest();
    sw.fake.emitRequestPaused(childTabId, login!);
    loginHop.sendHeaders();
    await new Promise<void>((resolve) => setImmediate(resolve));
    release();
    await vi.waitFor(
      () =>
        expect(sw.fake.chrome.debugger.sendCommand).toHaveBeenCalledWith(
          { tabId: childTabId },
          "Fetch.continueRequest",
          expect.objectContaining({ requestId: login!.requestId }),
        ),
      { interval: 1 },
    );
    await emitAndWaitForContinuation(sw.fake, loginResponse!, childTabId);
    loginHop.respond();

    await waitForFlows(sw, ([flow]) => {
      expect(flow!.flowData.samlLogs.map((log) => log.type)).toEqual([
        "UnauthenticatedResourceRequest",
        "IncomingSamlAuthnRequest",
        "OutgoingSamlAuthnRequest",
        "IncomingSamlResponse",
      ]);
      expect(recordedMessages(flow!).map((message) => message.capturedBy)).toEqual([
        "WebRequest",
        "WebRequest",
        "Fetch",
        "Fetch",
      ]);
    });
  });

  it("does not wait when the recording that is queued is of another tab", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    await sw.openTab(childTabId, parentTabId);
    await sw.openTab(otherChildTabId, parentTabId);

    const { release, held } = await holdTracingControl();
    await redirectToIdp(sw, { requestId: "w1", authnId: "other-tab", tabId: otherChildTabId });
    // The tracing control stays busy until the Fetch message of this tab is through.
    await emitAndWaitForContinuation(sw.fake, requestEvent("f1", spResourceUrl), childTabId);
    release();
    await held;
    await waitForFlows(sw, (flows) => expect(flows).toHaveLength(1));
  });
});

describe("the webRequest listeners", () => {
  async function startTracingAndCountListeners() {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    const count = sw.fake.webRequestListenerCount();
    expect(count).toBeGreaterThan(0);
    return { sw, count };
  }

  it("are not there before the tracing starts", async () => {
    const sw = await setUpServiceWorker();

    expect(sw.fake.webRequestListenerCount()).toBe(0);
  });

  it("are there while the tracing goes on, and gone after the user stops it", async () => {
    const { sw } = await startTracingAndCountListeners();

    expect(await sw.stopMonitoring(parentTabId)).toBeUndefined();

    expect(sw.fake.webRequestListenerCount()).toBe(0);
  });

  it("are gone when the start failed", async () => {
    const sw = await setUpServiceWorker();
    sw.fake.chrome.debugger.attach.mockRejectedValueOnce(new Error("Cannot attach"));

    expect(await sw.startMonitoring(parentTabId)).toBeInstanceOf(Error);

    expect(sw.fake.webRequestListenerCount()).toBe(0);
  });

  it("are gone when the parent tab closes", async () => {
    const { sw } = await startTracingAndCountListeners();

    sw.fake.closeTab(parentTabId);
    await sw.drain();

    expect(sw.fake.webRequestListenerCount()).toBe(0);
  });

  it("are gone when the user detaches the debugger from the banner", async () => {
    const { sw } = await startTracingAndCountListeners();

    sw.fake.cancelDebugger();
    await sw.drain();

    expect(sw.fake.webRequestListenerCount()).toBe(0);
  });

  it("are not added again when the tracing starts while it goes on", async () => {
    const { sw, count } = await startTracingAndCountListeners();

    expect(await sw.startMonitoring(parentTabId)).toBeUndefined();

    expect(sw.fake.webRequestListenerCount()).toBe(count);
  });

  it("are there again, once, after the service worker restarts during the tracing", async () => {
    const { sw, count } = await startTracingAndCountListeners();

    await sw.restartServiceWorker();
    await sw.drain();

    expect(sw.fake.webRequestListenerCount()).toBe(count);
    await sw.openTab(childTabId, parentTabId);
    await redirectToIdp(sw, { requestId: "w1", authnId: "after-restart" });
    await waitForFlows(sw, ([flow]) => {
      expect(recordedMessages(flow!).map((message) => message.capturedBy)).toEqual(
        Array(4).fill("WebRequest"),
      );
    });
  });

  it("are not there after the service worker restarts when no tracing goes on", async () => {
    const sw = await setUpServiceWorker();
    await sw.startTracing();
    expect(await sw.stopMonitoring(parentTabId)).toBeUndefined();

    await sw.restartServiceWorker();
    await sw.drain();

    expect(sw.fake.webRequestListenerCount()).toBe(0);
  });

  it("are gone when the user stops the tracing right after the service worker restarted", async () => {
    const { sw } = await startTracingAndCountListeners();

    await sw.restartServiceWorker();
    expect(await sw.stopMonitoring(parentTabId)).toBeUndefined();
    await sw.drain();

    expect(sw.fake.webRequestListenerCount()).toBe(0);
  });

  it("are there when the user starts the tracing right after the service worker restarted", async () => {
    const sw = await setUpServiceWorker();

    await sw.restartServiceWorker();
    await sw.startTracing();
    await sw.drain();

    expect(sw.fake.webRequestListenerCount()).toBeGreaterThan(0);
  });
});
