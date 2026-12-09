import {
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  type BridgeToExtensionMessage,
  type ExtensionToBridgeMessage,
} from "@jarvis-chrome/shared";
import { CdpDebuggerManager } from "./cdp-debugger.js";
import { MediaSniffer } from "./media-sniffer.js";
import { TabController } from "./tab-controller.js";

const KEEPALIVE_ALARM = "jarvis_bridge_keepalive";
const STORAGE_BRIDGE_URL_KEY = "bridgeHttpUrl";
const DEFAULT_HTTP_URL = `http://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`;

const cdp = new CdpDebuggerManager();
const mediaSniffer = new MediaSniffer();
const controller = new TabController(cdp, mediaSniffer);

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let isPaused = false;
let currentBridgeHttpUrl = DEFAULT_HTTP_URL;

function toWsUrl(httpUrl: string): string {
  return httpUrl.replace(/^http/, "ws").replace(/\/$/, "") + "/ws/extension";
}

function updateBadge(state: "connected" | "paused" | "offline"): void {
  if (state === "connected") {
    void chrome.action.setBadgeText({ text: "ON" });
    void chrome.action.setBadgeBackgroundColor({ color: "#78ffe2" });
    void chrome.action.setBadgeTextColor?.({ color: "#032722" });
  } else if (state === "paused") {
    void chrome.action.setBadgeText({ text: "II" });
    void chrome.action.setBadgeBackgroundColor({ color: "#ffd580" });
    void chrome.action.setBadgeTextColor?.({ color: "#051214" });
  } else {
    void chrome.action.setBadgeText({ text: "" });
  }
}

function sendToBridge(msg: ExtensionToBridgeMessage): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

async function broadcastTabs(): Promise<void> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    const tabs = await controller.listTabs();
    sendToBridge({ type: "tabs_updated", tabs });
  } catch {
    // ignore
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer) return;
  const delay = Math.min(15_000, 1200 * Math.pow(1.5, reconnectAttempt));
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectBridge();
  }, delay);
}

async function loadConfig(): Promise<void> {
  const stored = await chrome.storage.local.get([STORAGE_BRIDGE_URL_KEY]);
  if (typeof stored[STORAGE_BRIDGE_URL_KEY] === "string" && stored[STORAGE_BRIDGE_URL_KEY]) {
    currentBridgeHttpUrl = stored[STORAGE_BRIDGE_URL_KEY];
  }
}

async function connectBridge(): Promise<void> {
  await loadConfig();

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    const socket = new WebSocket(toWsUrl(currentBridgeHttpUrl));
    ws = socket;

    socket.onopen = async () => {
      reconnectAttempt = 0;
      updateBadge(isPaused ? "paused" : "connected");
      const tabs = await controller.listTabs();
      sendToBridge({
        type: "extension_hello",
        version: chrome.runtime.getManifest().version,
        tabs,
        paused: isPaused,
      });
    };

    socket.onmessage = async (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as BridgeToExtensionMessage;
        if (msg.type === "ping") {
          sendToBridge({ type: "pong", ts: Date.now() });
          return;
        }
        if (msg.type === "rpc_request") {
          try {
            const result = await controller.execute(msg.action, msg.params);
            sendToBridge({
              type: "rpc_response",
              id: msg.id,
              ok: true,
              result,
            });
          } catch (err) {
            sendToBridge({
              type: "rpc_response",
              id: msg.id,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      } catch {
        // ignore malformed frame
      }
    };

    socket.onclose = () => {
      if (ws === socket) ws = null;
      updateBadge("offline");
      scheduleReconnect();
    };

    socket.onerror = () => {
      try {
        socket.close();
      } catch {
        // ignore
      }
    };
  } catch {
    updateBadge("offline");
    scheduleReconnect();
  }
}

// Open Side Panel when clicking extension toolbar button
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// Keepalive alarm for MV3 service worker resilience
chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      void connectBridge();
    } else {
      sendToBridge({ type: "pong", ts: Date.now() });
    }
  }
});

// Listen for tab updates to keep bridge synced
let tabSyncTimer: ReturnType<typeof setTimeout> | null = null;
const triggerTabSync = () => {
  if (tabSyncTimer) clearTimeout(tabSyncTimer);
  tabSyncTimer = setTimeout(() => {
    tabSyncTimer = null;
    void broadcastTabs();
  }, 200);
};

chrome.tabs.onActivated.addListener(triggerTabSync);
chrome.tabs.onCreated.addListener(triggerTabSync);
chrome.tabs.onRemoved.addListener(triggerTabSync);
chrome.tabs.onUpdated.addListener((_, changeInfo) => {
  if (changeInfo.status === "complete" || changeInfo.title || changeInfo.url) {
    triggerTabSync();
  }
});

// Messages from content script (e.g. user clicked "Parar" on page overlay) or side panel
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "agy_user_takeover") {
    isPaused = true;
    updateBadge("paused");
    sendToBridge({
      type: "agent_paused",
      paused: true,
      tabId: sender.tab?.id,
      reason: "Usuário clicou em Parar no overlay da página.",
    });
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === "jarvis_set_paused" || message?.type === "agy_set_paused") {
    isPaused = Boolean(message.paused);
    updateBadge(ws && ws.readyState === WebSocket.OPEN ? (isPaused ? "paused" : "connected") : "offline");
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === "jarvis_reconnect_bridge" || message?.type === "agy_reconnect_bridge") {
    if (typeof message.bridgeHttpUrl === "string" && message.bridgeHttpUrl) {
      currentBridgeHttpUrl = message.bridgeHttpUrl;
      void chrome.storage.local.set({ [STORAGE_BRIDGE_URL_KEY]: currentBridgeHttpUrl });
    }
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
    reconnectAttempt = 0;
    void connectBridge();
    sendResponse({ ok: true });
    return true;
  }

  return false;
});

void connectBridge();
