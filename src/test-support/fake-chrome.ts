/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import type Protocol from "devtools-protocol";
import { vi } from "vitest";
import manifest from "../../public/manifest.json" with { type: "json" };

type MessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) => boolean | void;

type DebuggerListener = (source: chrome.debugger.Debuggee, method: string, params?: object) => void;

type DetachListener = (source: chrome.debugger.Debuggee, reason: string) => void;

type SidePanelClosedListener = (info: chrome.sidePanel.PanelClosedInfo) => void;

type TabCreatedListener = (tab: { id?: number; openerTabId?: number }) => void;

type WebRequestEventName =
  | "onBeforeRequest"
  | "onSendHeaders"
  | "onBeforeRedirect"
  | "onResponseStarted"
  | "onErrorOccurred";

type WebRequestFilter = { urls: string[]; types?: string[]; tabId?: number };

type WebRequestListener = (details: Record<string, unknown>) => void;

type WebRequestRegistration = {
  listener: WebRequestListener;
  filter: WebRequestFilter;
  extraInfoSpec: string[];
};

// What each event takes in extraInfoSpec. "blocking" is left out, as the extension has no
// webRequestBlocking permission.
const webRequestExtraInfoSpecs: Record<WebRequestEventName, string[]> = {
  onBeforeRequest: ["requestBody", "extraHeaders"],
  onSendHeaders: ["requestHeaders", "extraHeaders"],
  onBeforeRedirect: ["responseHeaders", "extraHeaders"],
  onResponseStarted: ["responseHeaders", "extraHeaders"],
  onErrorOccurred: ["extraHeaders"],
};

// The fields that a listener gets only when extraInfoSpec asks for them.
const webRequestOptionalFields = ["requestBody", "requestHeaders", "responseHeaders"];

// What a test gives to emitWebRequest. The fake fills in the fields that Chrome always sets.
export type WebRequestInput = {
  requestId: string;
  tabId: number;
  url: string;
  method?: string;
  type?: string;
  documentLifecycle?: string;
  requestBody?: unknown;
  requestHeaders?: chrome.webRequest.HttpHeader[];
  statusCode?: number;
  responseHeaders?: chrome.webRequest.HttpHeader[];
  redirectUrl?: string;
  error?: string;
};

function matchesUrlPattern(url: string, pattern: string): boolean {
  const match = /^(\*|https?):\/\/([^/]*)(\/.*)$/.exec(pattern);
  const parsed = URL.parse(url);
  if (match === null || parsed === null) {
    return false;
  }
  const [, scheme, host, path] = match;
  const escapedPath = path!.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
  return (
    (scheme === "*"
      ? ["http:", "https:"].includes(parsed.protocol)
      : `${scheme}:` === parsed.protocol) &&
    (host === "*" ||
      parsed.hostname === host ||
      (host!.startsWith("*.") && parsed.hostname.endsWith(host!.slice(1)))) &&
    new RegExp(`^${escapedPath}$`).test(parsed.pathname + parsed.search)
  );
}

function toJsonValue(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

export function installFakeChrome() {
  const storage = new Map<string, unknown>();
  const attachedTabs = new Set<number>();
  const otherDebuggerTabs = new Set<number>();
  // Like Chrome, requests pause only after Fetch.enable on the current attachment.
  const fetchEnabledTabs = new Set<number>();
  const networkEnabledTabs = new Set<number>();
  const messageListeners: MessageListener[] = [];
  const debuggerListeners: DebuggerListener[] = [];
  const detachListeners: DetachListener[] = [];
  const sidePanelClosedListeners: SidePanelClosedListener[] = [];
  const tabCreatedListeners: TabCreatedListener[] = [];
  const tabsWithoutSidePanel = new Set<number>();
  const closedTabs = new Set<number>();
  const openerTabIds = new Map<number, number>();
  const responseBodies = new Map<string, Protocol.Fetch.GetResponseBodyResponse>();
  const networkAnswers = new Map<string, () => Promise<unknown>>();
  const toNetworkAnswerKey = (method: string, requestId: string) => `${method} ${requestId}`;
  const webRequestRegistrations: Record<WebRequestEventName, WebRequestRegistration[]> = {
    onBeforeRequest: [],
    onSendHeaders: [],
    onBeforeRedirect: [],
    onResponseStarted: [],
    onErrorOccurred: [],
  };

  const newWebRequestEvent = (name: WebRequestEventName) => ({
    addListener: (
      listener: WebRequestListener,
      filter: WebRequestFilter,
      extraInfoSpec: string[] = [],
    ) => {
      // Like Chrome, an event does not take a filter without urls, nor an option it does not know.
      if (!Array.isArray(filter?.urls)) {
        throw new Error("Invalid value for argument 2. Property 'urls': Value must be an array.");
      }
      for (const option of extraInfoSpec) {
        if (!webRequestExtraInfoSpecs[name].includes(option)) {
          throw new Error(`Invalid value for argument 3. Unexpected '${option}'.`);
        }
      }
      webRequestRegistrations[name].push({ listener, filter, extraInfoSpec });
    },
    removeListener: (listener: WebRequestListener) => {
      webRequestRegistrations[name] = webRequestRegistrations[name].filter(
        (registration) => registration.listener !== listener,
      );
    },
    hasListener: (listener: WebRequestListener) =>
      webRequestRegistrations[name].some((registration) => registration.listener === listener),
  });

  const fakeChrome = {
    storage: {
      session: {
        get: async (keys: string[] | null) =>
          Object.fromEntries(
            (keys ?? [...storage.keys()])
              .filter((key) => storage.has(key))
              .map((key) => [key, structuredClone(storage.get(key))]),
          ),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) {
            storage.set(key, structuredClone(value));
          }
        }),
        remove: async (keys: string | string[]) => {
          for (const key of typeof keys === "string" ? [keys] : keys) {
            storage.delete(key);
          }
        },
        getKeys: async () => [...storage.keys()],
      },
    },
    runtime: {
      ContextType: { SIDE_PANEL: "SIDE_PANEL" },
      getManifest: () => manifest,
      onMessage: {
        addListener: (listener: MessageListener) => messageListeners.push(listener),
      },
      sendMessage: vi.fn(
        async (message: unknown): Promise<unknown> =>
          new Promise((resolve) => {
            // Like Chrome, both the message and the response go through JSON serialization.
            const sendResponse = (response?: unknown) => resolve(toJsonValue(response));
            let awaitingResponse = false;
            for (const listener of messageListeners) {
              if (listener(toJsonValue(message), {}, sendResponse) === true) {
                awaitingResponse = true;
              }
            }
            if (!awaitingResponse) {
              resolve(undefined);
            }
          }),
      ),
    },
    debugger: {
      attach: vi.fn(async ({ tabId }: { tabId: number }, _version: string) => {
        if (closedTabs.has(tabId)) {
          throw new Error(`No tab with given id ${tabId}.`);
        }
        // Like Chrome, another client such as DevTools does not keep this extension from attaching.
        if (attachedTabs.has(tabId)) {
          throw new Error(`Another debugger is already attached to the tab with id: ${tabId}.`);
        }
        attachedTabs.add(tabId);
      }),
      detach: vi.fn(async ({ tabId }: { tabId: number }) => {
        if (!attachedTabs.delete(tabId)) {
          throw new Error(`Debugger is not attached to the tab with id: ${tabId}.`);
        }
        fetchEnabledTabs.delete(tabId);
        networkEnabledTabs.delete(tabId);
        // Explicit detach does not fire onDetach.
      }),
      getTargets: async () =>
        [...attachedTabs, ...otherDebuggerTabs].map((tabId) => ({
          id: String(tabId),
          tabId,
          attached: true,
          type: "page",
        })),
      onEvent: {
        addListener: (listener: DebuggerListener) => debuggerListeners.push(listener),
      },
      onDetach: {
        addListener: (listener: DetachListener) => detachListeners.push(listener),
      },
      sendCommand: vi.fn(
        async ({ tabId }: { tabId: number }, method: string, params?: { requestId?: string }) => {
          if (!attachedTabs.has(tabId)) {
            throw new Error(`Debugger is not attached to tab ${tabId}`);
          }
          switch (method) {
            case "Fetch.enable":
              fetchEnabledTabs.add(tabId);
              return;
            case "Page.enable":
              return;
            case "Network.enable":
              networkEnabledTabs.add(tabId);
              return;
            case "Network.disable":
              networkEnabledTabs.delete(tabId);
              return;
            case "Network.streamResourceContent":
            case "Network.getResponseBody": {
              const answer = networkAnswers.get(
                toNetworkAnswerKey(method, params?.requestId ?? ""),
              );
              if (answer === undefined) {
                throw new Error(`${method} failed for ${params?.requestId}`);
              }
              return await answer();
            }
            case "Fetch.continueRequest":
            case "Fetch.continueResponse":
              return;
            case "Fetch.getResponseBody": {
              const body = responseBodies.get(params?.requestId ?? "");
              if (body === undefined) {
                throw new Error(`No response body for ${params?.requestId}`);
              }
              return structuredClone(body);
            }
            default:
              throw new Error(`Unsupported debugger command: ${method}`);
          }
        },
      ),
    },
    webRequest: {
      onBeforeRequest: newWebRequestEvent("onBeforeRequest"),
      onSendHeaders: newWebRequestEvent("onSendHeaders"),
      onBeforeRedirect: newWebRequestEvent("onBeforeRedirect"),
      onResponseStarted: newWebRequestEvent("onResponseStarted"),
      onErrorOccurred: newWebRequestEvent("onErrorOccurred"),
    },
    action: {
      onClicked: { addListener: vi.fn() },
      setIcon: vi.fn((_details: unknown, callback: () => void) => callback()),
      setBadgeText: vi.fn((_details: unknown, callback: () => void) => callback()),
      setBadgeTextColor: vi.fn((_details: unknown, callback: () => void) => callback()),
      setBadgeBackgroundColor: vi.fn((_details: unknown, callback: () => void) => callback()),
    },
    sidePanel: {
      onClosed: {
        addListener: (listener: SidePanelClosedListener) => sidePanelClosedListeners.push(listener),
      },
    },
    windows: {
      onCreated: { addListener: () => {} },
      getAll: async () => [],
    },
    tabs: {
      onCreated: {
        addListener: (listener: TabCreatedListener) => tabCreatedListeners.push(listener),
      },
      onReplaced: { addListener: () => {} },
      query: async () => [],
      get: async (tabId: number) => {
        if (closedTabs.has(tabId)) {
          throw new Error(`No tab with id: ${tabId}.`);
        }
        const openerTabId = openerTabIds.get(tabId);
        return { id: tabId, ...(openerTabId === undefined ? {} : { openerTabId }) };
      },
    },
  };

  vi.stubGlobal("chrome", fakeChrome);

  // Chrome detaches the debugger and fires onDetach when the debugging ends from outside SSOView.
  const detachFromOutside = (tabId: number, reason: string) => {
    if (!attachedTabs.delete(tabId)) {
      return;
    }
    fetchEnabledTabs.delete(tabId);
    networkEnabledTabs.delete(tabId);
    for (const listener of detachListeners) {
      listener({ tabId }, reason);
    }
  };

  function closeSidePanel(tabId: number) {
    for (const listener of sidePanelClosedListeners) {
      listener({ tabId, path: "/side-panel.html", windowId: 1 });
    }
  }

  // Chrome creates the tab before tabs.onCreated reaches the service worker. Any tab ID that is
  // not closed exists, so only a tab with an opener needs creating.
  const createTab = (tabId: number, openerTabId: number) => {
    openerTabIds.set(tabId, openerTabId);
  };

  // Like Chrome, a listener gets the event only when the filter lets it through, and gets the
  // request body and the headers only when it asked for them. Without extraHeaders, Chrome also
  // leaves out some headers, which the fake does only for the cookies.
  function emitWebRequest(name: WebRequestEventName, input: WebRequestInput) {
    const details: Record<string, unknown> = {
      method: "GET",
      type: "main_frame",
      documentLifecycle: "active",
      frameId: 0,
      parentFrameId: -1,
      frameType: "outermost_frame",
      timeStamp: Date.now(),
      ...input,
    };
    for (const { listener, filter, extraInfoSpec } of webRequestRegistrations[name]) {
      if (
        !filter.urls.some((pattern) => matchesUrlPattern(input.url, pattern)) ||
        (filter.types !== undefined && !filter.types.includes(details.type as string)) ||
        (filter.tabId !== undefined && filter.tabId !== input.tabId)
      ) {
        continue;
      }
      const delivered = structuredClone(details);
      for (const field of webRequestOptionalFields) {
        if (!extraInfoSpec.includes(field)) {
          delete delivered[field];
        }
      }
      if (!extraInfoSpec.includes("extraHeaders")) {
        for (const [field, restricted] of [
          ["requestHeaders", "cookie"],
          ["responseHeaders", "set-cookie"],
        ] as const) {
          const headers = delivered[field] as chrome.webRequest.HttpHeader[] | undefined;
          if (headers !== undefined) {
            delivered[field] = headers.filter((header) => header.name.toLowerCase() !== restricted);
          }
        }
      }
      listener(delivered);
    }
  }

  return {
    chrome: fakeChrome,
    responseBodies,
    emitWebRequest,
    webRequestListenerCount: () =>
      Object.values(webRequestRegistrations).reduce((count, list) => count + list.length, 0),
    emitRequestPaused(tabId: number, event: Protocol.Fetch.RequestPausedEvent) {
      if (!fetchEnabledTabs.has(tabId) || debuggerListeners.length === 0) {
        throw new Error("No debugger listener with Fetch enabled");
      }
      for (const listener of debuggerListeners) {
        listener({ tabId }, "Fetch.requestPaused", structuredClone(event));
      }
    },
    answerNetworkCommand(
      method: "Network.streamResourceContent" | "Network.getResponseBody",
      requestId: string,
      answer: () => Promise<unknown>,
    ) {
      networkAnswers.set(toNetworkAnswerKey(method, requestId), answer);
    },
    isNetworkEnabled: (tabId: number) => networkEnabledTabs.has(tabId),
    // Like Chrome, the events come only while Network is enabled.
    emitNetworkEvent(tabId: number, method: string, params: object) {
      if (!networkEnabledTabs.has(tabId)) {
        return;
      }
      for (const listener of debuggerListeners) {
        listener({ tabId }, method, structuredClone(params));
      }
    },
    closeSidePanel,
    async attachAsPredicted(tabId: number) {
      await fakeChrome.debugger.attach({ tabId }, "1.3");
      await fakeChrome.debugger.sendCommand({ tabId }, "Fetch.enable");
      await fakeChrome.debugger.sendCommand({ tabId }, "Network.enable");
    },
    attachOtherDebugger(tabId: number) {
      otherDebuggerTabs.add(tabId);
    },
    createTab,
    // openerTabId is absent when no tab opened it.
    openTab(tabId: number, openerTabId?: number) {
      tabsWithoutSidePanel.add(tabId);
      if (openerTabId !== undefined) {
        createTab(tabId, openerTabId);
      }
      for (const listener of tabCreatedListeners) {
        listener({ id: tabId, ...(openerTabId === undefined ? {} : { openerTabId }) });
      }
    },
    // Like Chrome, sidePanel.onClosed fires before onDetach.
    closeTab(tabId: number, { sidePanelOpen = !tabsWithoutSidePanel.has(tabId) } = {}) {
      closedTabs.add(tabId);
      if (sidePanelOpen) {
        closeSidePanel(tabId);
      }
      detachFromOutside(tabId, "target_closed");
    },
    // Chrome detaches the debugger with target_closed although the tab still exists. In Chrome,
    // navigating the tab to a chrome:// page, or a frame of another extension starting to load,
    // does this.
    detachWithTabOpen(tabId: number) {
      detachFromOutside(tabId, "target_closed");
    },
    // Like Chrome, a restart of the service worker drops every listener. The debugger stays
    // attached and the session storage stays.
    dropListeners() {
      for (const listeners of [
        messageListeners,
        debuggerListeners,
        detachListeners,
        sidePanelClosedListeners,
        tabCreatedListeners,
      ]) {
        listeners.length = 0;
      }
      for (const name of Object.keys(webRequestRegistrations) as WebRequestEventName[]) {
        webRequestRegistrations[name] = [];
      }
    },
    // Like Chrome, detaching from the debugger banner detaches every tab the extension is
    // debugging.
    cancelDebugger() {
      for (const tabId of [...attachedTabs]) {
        detachFromOutside(tabId, "canceled_by_user");
      }
    },
  };
}
