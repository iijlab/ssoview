/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { Base64 } from "js-base64";
import { describe, expect, it, vi } from "vitest";
import {
  drainTracingControl,
  installServiceWorkerEnvironment,
} from "@/test-support/service-worker-environment.ts";
import {
  authnRequestXml,
  makeIdpUrl,
  requestEvent,
  responseXml,
} from "@/test-support/service-worker-scenario.ts";

// The fake follows what Chrome 158 does: the order of the events, the two commands failing as they
// do below, and the answers that do not come while Fetch holds the next navigation.

const parentTabId = 1;
const childTabId = 2;
const otherChildTabId = 3;

const acsUrl = "https://sp.example.com/acs";
const loaderId = "LOADER-1";
const loginHtml = `<form method="post" action="${acsUrl}"><input name="SAMLResponse" value="${Base64.encode(responseXml)}"></form><p>Log in 😀</p>`;
const loginBytes = new TextEncoder().encode(loginHtml);

const notFound = "Request with the provided ID does not exists";
const finishedLoading = "Request with the provided ID has already finished loading";

function toBase64(bytes: Uint8Array) {
  return Base64.fromUint8Array(bytes);
}

async function setUpChildTab({ fakeTimers = false } = {}) {
  const { fake, takeWarnings } = installServiceWorkerEnvironment();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.resetModules();
  await import("@/service-worker/index.ts");
  const { startMonitoring, stopMonitoring } = await import("@/common/rpc.ts");
  const { getSessionSummaries } = await import("@/common/services/session-manager.ts");
  const { loadFlowData } = await import("@/report-page/app-builders.ts");

  const stream = Promise.withResolvers<{ bufferedData: string }>();
  const get = Promise.withResolvers<{ body: string; base64Encoded: boolean }>();
  fake.answerNetworkCommand("Network.streamResourceContent", loaderId, () => stream.promise);
  fake.answerNetworkCommand("Network.getResponseBody", loaderId, () => get.promise);

  expect(await startMonitoring(parentTabId)).toBeUndefined();
  const idpUrl = await makeIdpUrl(authnRequestXml);

  async function openChildTab(tabId = childTabId) {
    fake.openTab(tabId, parentTabId);
    await drainTracingControl();
  }
  await openChildTab();

  const emitNetwork = (method: string, params: object = {}) =>
    fake.emitNetworkEvent(childTabId, `Network.${method}`, { requestId: loaderId, ...params });

  async function loginMessages() {
    const summaries = await getSessionSummaries(parentTabId);
    if (summaries instanceof Error) throw summaries;
    const messages = [];
    for (const { sessionId } of summaries) {
      const flowData = await loadFlowData(sessionId);
      if (flowData instanceof Error) throw flowData;
      messages.push(...flowData.httpMessages);
    }
    return messages;
  }

  const sentCommands = (method: string) =>
    fake.chrome.debugger.sendCommand.mock.calls.filter(([, sent]) => sent === method);

  if (fakeTimers) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  }

  return {
    fake,
    idpUrl,
    stream,
    get,
    stopMonitoring,
    openChildTab,
    respondThroughWebRequest(tabId = childTabId, statusCode = 200, requestId = `w-${tabId}`) {
      const input = { requestId, tabId, url: idpUrl, requestHeaders: [] };
      fake.emitWebRequest("onBeforeRequest", input);
      fake.emitWebRequest("onSendHeaders", input);
      fake.emitWebRequest("onResponseStarted", {
        ...input,
        statusCode,
        responseHeaders: [{ name: "Content-Type", value: "text/html" }],
      });
    },
    respondThroughNetwork(url = idpUrl) {
      emitNetwork("responseReceived", { loaderId, type: "Document", response: { url } });
    },
    receiveData(bytes: Uint8Array) {
      emitNetwork("dataReceived", { data: toBase64(bytes) });
    },
    finishLoading: () => emitNetwork("loadingFinished"),
    failLoading: () => emitNetwork("loadingFailed", { errorText: "net::ERR_ABORTED" }),
    pauseNextNavigation(requestId = "fetch-acs") {
      fake.emitRequestPaused(childTabId, requestEvent(requestId, acsUrl, "a=b"));
    },
    sentCommands,
    async expectResponseBody(body: string | undefined) {
      await vi.waitFor(
        async () => {
          const response = (await loginMessages()).find((m) => m.type === "Response");
          expect(response).toMatchObject({ url: idpUrl, capturedBy: "WebRequest" });
          expect(response!.body).toBe(body);
        },
        { interval: 1 },
      );
    },
    loginMessages,
    takeWarnings,
    async httpMessageUrls() {
      return Object.entries(await fake.chrome.storage.session.get(null))
        .filter(([key]) => JSON.parse(key).kind === "http")
        .map(([, httpMessage]) => (httpMessage as { url: string }).url);
    },
    async expectNextNavigationContinued() {
      await vi.waitFor(() => expect(sentCommands("Fetch.continueRequest")).toHaveLength(1), {
        interval: 1,
      });
    },
  };
}

type ChildTab = Awaited<ReturnType<typeof setUpChildTab>>;

const turnsToFinishRecording = 20;

async function settle() {
  for (let i = 0; i < turnsToFinishRecording; i++) {
    await drainTracingControl();
  }
}

async function expectWaiting(tab: ChildTab) {
  await settle();
  expect((await tab.loginMessages()).map((message) => message.type)).toEqual(["Request"]);
}

describe("the body of the page that a child tab opens first", () => {
  it("is put together in order when data comes before the answer that started the stream", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.receiveData(loginBytes.slice(20));
    tab.stream.resolve({ bufferedData: toBase64(loginBytes.slice(0, 20)) });
    await settle();
    tab.finishLoading();

    await tab.expectResponseBody(loginHtml);
  });

  it("is put together from the data that came with and after the start of the stream", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    const cutInsideCharacter = loginBytes.length - 6;
    tab.stream.resolve({ bufferedData: toBase64(loginBytes.slice(0, cutInsideCharacter)) });
    await settle();
    tab.receiveData(loginBytes.slice(cutInsideCharacter));
    tab.finishLoading();

    await tab.expectResponseBody(loginHtml);
  });

  it("shows the SAML Response in the SSO flow", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes) });
    tab.finishLoading();
    await tab.expectResponseBody(loginHtml);

    const { getSamlLogTypes } = await loadSamlLogReader();
    expect(await getSamlLogTypes()).toContain("IncomingSamlResponse");
  });

  it.each([
    { name: "text", answer: { body: loginHtml, base64Encoded: false } },
    { name: "Base64", answer: { body: Base64.encode(loginHtml), base64Encoded: true } },
  ])(
    "is read with getResponseBody, given as $name, when the page finished before the stream started",
    async ({ answer }) => {
      const tab = await setUpChildTab();
      tab.respondThroughWebRequest();
      tab.respondThroughNetwork();
      tab.finishLoading();
      tab.get.resolve(answer);

      await tab.expectResponseBody(loginHtml);
      tab.stream.reject(new Error(finishedLoading));
    },
  );

  it("is missing, and the response is recorded, when neither command finds the page", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    // Network was enabled late in the renderer, so loadingFinished never comes.
    tab.stream.reject(new Error(notFound));
    tab.get.reject(new Error("No resource with given identifier found"));

    await tab.expectResponseBody(undefined);
  });

  it("is missing when the loading failed in the middle of the page", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes.slice(0, 20)) });
    await settle();
    tab.failLoading();

    await tab.expectResponseBody(undefined);
  });

  it("is missing when no Network event comes within a second", async () => {
    const tab = await setUpChildTab({ fakeTimers: true });
    tab.respondThroughWebRequest();
    await expectWaiting(tab);
    await vi.advanceTimersByTimeAsync(999);
    await expectWaiting(tab);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();

    await tab.expectResponseBody(undefined);
  });

  it("is waited for as long as the page loads", async () => {
    const tab = await setUpChildTab({ fakeTimers: true });
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes.slice(0, 20)) });
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    await expectWaiting(tab);
    tab.receiveData(loginBytes.slice(20));
    tab.finishLoading();
    vi.useRealTimers();

    await tab.expectResponseBody(loginHtml);
  });

  it("is not waited for any more when the next response comes, which has a time limit of its own", async () => {
    const tab = await setUpChildTab({ fakeTimers: true });
    tab.respondThroughWebRequest(childTabId, 200, "first");
    await vi.advanceTimersByTimeAsync(500);
    tab.respondThroughWebRequest(childTabId, 200, "second");
    await vi.advanceTimersByTimeAsync(500);
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes) });
    tab.finishLoading();
    vi.useRealTimers();

    await vi.waitFor(
      async () =>
        expect(
          (await tab.loginMessages()).filter((m) => m.type === "Response").map((m) => m.body),
        ).toEqual([undefined, loginHtml]),
      { interval: 1 },
    );
  });

  it("is not taken from a frame or a script in the page", async () => {
    const tab = await setUpChildTab();
    tab.fake.answerNetworkCommand("Network.streamResourceContent", "OTHER", async () => ({
      bufferedData: Base64.encode("other"),
    }));
    tab.respondThroughWebRequest();
    for (const response of [
      { requestId: "OTHER", loaderId: "OTHER", type: "Document", response: { url: acsUrl } },
      { requestId: "OTHER", loaderId, type: "Script", response: { url: tab.idpUrl } },
    ]) {
      tab.fake.emitNetworkEvent(childTabId, "Network.responseReceived", response);
      tab.fake.emitNetworkEvent(childTabId, "Network.loadingFinished", { requestId: "OTHER" });
    }
    await expectWaiting(tab);
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes) });
    tab.finishLoading();

    await tab.expectResponseBody(loginHtml);
  });

  it("is not waited for when the response is a redirect", async () => {
    const tab = await setUpChildTab({ fakeTimers: true });
    tab.respondThroughWebRequest(childTabId, 304);
    vi.useRealTimers();

    await tab.expectResponseBody(undefined);
    expect(tab.sentCommands("Network.streamResourceContent")).toEqual([]);
  });
});

describe("the next navigation that Fetch paused while the body is waited for", () => {
  it("goes on after 0.1 s when the answers to the commands do not come", async () => {
    const tab = await setUpChildTab({ fakeTimers: true });
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.finishLoading();
    tab.pauseNextNavigation();
    await vi.advanceTimersByTimeAsync(99);
    await expectWaiting(tab);
    expect(tab.sentCommands("Fetch.continueRequest")).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();

    await tab.expectNextNavigationContinued();
    await tab.expectResponseBody(undefined);
  });

  it("goes on although it was paused before the recording of the response had its turn", async () => {
    const tab = await setUpChildTab({ fakeTimers: true });
    const { runTracingControl } = await import("@/service-worker/tracing-control-serializer.ts");
    const gate = Promise.withResolvers<void>();
    const held = runTracingControl(() => gate.promise);
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.pauseNextNavigation();
    await vi.advanceTimersByTimeAsync(100);
    gate.resolve();
    await held;
    vi.useRealTimers();

    await tab.expectNextNavigationContinued();
  });

  it("waits for the rest of the page for up to 1 s when the stream started", async () => {
    const tab = await setUpChildTab({ fakeTimers: true });
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes.slice(0, 20)) });
    await settle();
    tab.pauseNextNavigation();
    await vi.advanceTimersByTimeAsync(900);
    await expectWaiting(tab);
    tab.receiveData(loginBytes.slice(20));
    tab.finishLoading();
    vi.useRealTimers();

    await tab.expectNextNavigationContinued();
    await tab.expectResponseBody(loginHtml);
  });

  it("goes on after 1 s, without the part of the body that came", async () => {
    const tab = await setUpChildTab({ fakeTimers: true });
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes.slice(0, 20)) });
    await settle();
    tab.pauseNextNavigation();
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();

    await tab.expectNextNavigationContinued();
    await tab.expectResponseBody(undefined);
  });
});

describe("while the body is waited for", () => {
  it("another child tab is recorded", async () => {
    const tab = await setUpChildTab();
    await tab.openChildTab(otherChildTabId);
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    await expectWaiting(tab);

    tab.respondThroughWebRequest(otherChildTabId, 304);

    await vi.waitFor(
      async () =>
        expect(
          (await tab.loginMessages()).filter((m) => m.tabId === otherChildTabId).map((m) => m.type),
        ).toEqual(["Request", "Response"]),
      { interval: 1 },
    );
  });

  it("the user can stop the tracing, and the response is not recorded", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    await expectWaiting(tab);

    expect(await tab.stopMonitoring(parentTabId)).toBeUndefined();

    await expectWaiting(tab);
  });

  it("the user can stop the tracing, and the next navigation that Fetch paused is not recorded", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes.slice(0, 20)) });
    await settle();
    tab.pauseNextNavigation();
    await settle();

    expect(await tab.stopMonitoring(parentTabId)).toBeUndefined();
    await settle();

    expect(await tab.httpMessageUrls()).toEqual([tab.idpUrl]);
    expect(tab.takeWarnings()).toEqual([
      ["No ongoing tracing session, skipping the HTTP message:", { tabId: childTabId }],
    ]);
    // The stop detached the tab, so Chrome lets the navigation go on without the command.
    expect(vi.mocked(console.error).mock.calls.map(([message]) => message)).toEqual([
      "Failed to send Fetch.continueRequest command:",
    ]);
    vi.mocked(console.error).mockClear();
  });

  it("the child tab can go away, and the response is not recorded", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes.slice(0, 20)) });
    await expectWaiting(tab);

    tab.fake.closeTab(childTabId);

    await expectWaiting(tab);
    const { getWebRequestRecording } = await import("@/service-worker/web-request-interceptor.ts");
    expect(getWebRequestRecording(childTabId)).toBeUndefined();
  });
});

describe("Network in a child tab", () => {
  it("is disabled once the body was read", async () => {
    const tab = await setUpChildTab();
    expect(tab.fake.isNetworkEnabled(childTabId)).toBe(true);
    tab.respondThroughWebRequest();
    tab.respondThroughNetwork();
    tab.stream.resolve({ bufferedData: toBase64(loginBytes) });
    tab.finishLoading();
    await tab.expectResponseBody(loginHtml);

    expect(tab.fake.isNetworkEnabled(childTabId)).toBe(false);
  });

  it("is disabled when Fetch records the page, so that no body is needed", async () => {
    const tab = await setUpChildTab();
    tab.respondThroughNetwork();
    await settle();

    expect(tab.fake.isNetworkEnabled(childTabId)).toBe(false);
    expect(tab.sentCommands("Network.streamResourceContent")).toEqual([]);
  });

  it("is not enabled in the parent tab", async () => {
    const tab = await setUpChildTab();

    expect(tab.fake.isNetworkEnabled(parentTabId)).toBe(false);
  });
});

async function loadSamlLogReader() {
  const { getSessionSummaries } = await import("@/common/services/session-manager.ts");
  const { loadFlowData } = await import("@/report-page/app-builders.ts");
  return {
    async getSamlLogTypes() {
      const summaries = await getSessionSummaries(parentTabId);
      if (summaries instanceof Error) throw summaries;
      const flowData = await loadFlowData(summaries[0]!.sessionId);
      if (flowData instanceof Error) throw flowData;
      return flowData.samlLogs.map((samlLog) => samlLog.type);
    },
  };
}
