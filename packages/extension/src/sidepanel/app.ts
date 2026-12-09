import {
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  type ActionLogEntry,
  type ActiveAgentTabInfo,
  type MediaItem,
  type PermissionConfig,
  type SidePanelStreamEvent,
  type TabInfo,
} from "@jarvis-chrome/shared";

const STORAGE_BRIDGE_URL_KEY = "bridgeHttpUrl";
const DEFAULT_HTTP_URL = `http://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`;

interface ModelOption {
  id: string;
  label: string;
}

let bridgeHttpUrl = DEFAULT_HTTP_URL;
let ws: WebSocket | null = null;
let extensionConnected = false;
let bridgeOnline = false;
let isPaused = false;
let currentConversationId: string | undefined;
let activeRequestId: string | null = null;
let currentTabs: TabInfo[] = [];
let actionLogs: ActionLogEntry[] = [];
let activeAgentTab: ActiveAgentTabInfo | null = null;
let activeAssistantEl: HTMLDivElement | null = null;
let activeAssistantText = "";
let activeToolsMap = new Map<number, { name: string; state: string }>();

// DOM refs
const statusDot = document.getElementById("status-dot")!;
const statusText = document.getElementById("status-text")!;
const offlineBanner = document.getElementById("offline-banner")!;
const btnPause = document.getElementById("btn-pause") as HTMLButtonElement;
const pauseLabel = document.getElementById("pause-label")!;
const btnNewChat = document.getElementById("btn-new-chat") as HTMLButtonElement;
const chatMessages = document.getElementById("chat-messages")!;
const emptyState = document.getElementById("empty-state")!;
const promptInput = document.getElementById("prompt-input") as HTMLTextAreaElement;
const btnSend = document.getElementById("btn-send") as HTMLButtonElement;
const btnStopChat = document.getElementById("btn-stop-chat") as HTMLButtonElement;
const toggleActiveTab = document.getElementById("toggle-active-tab") as HTMLInputElement;
const activeTabPill = document.getElementById("active-tab-pill")!;
const modelSelect = document.getElementById("model-select") as HTMLSelectElement;
const activityCount = document.getElementById("activity-count")!;
const tabsCount = document.getElementById("tabs-count")!;
const tabsList = document.getElementById("tabs-list")!;
const actionsList = document.getElementById("actions-list")!;
const btnRefreshTabs = document.getElementById("btn-refresh-tabs") as HTMLButtonElement;
const mediaCount = document.getElementById("media-count")!;
const mediaList = document.getElementById("media-list")!;
const btnRefreshMedia = document.getElementById("btn-refresh-media") as HTMLButtonElement;
const agentTabBar = document.getElementById("agent-tab-bar")!;
const agentTabTitle = document.getElementById("agent-tab-title")!;
const agentTabAction = document.getElementById("agent-tab-action")!;
const btnJumpAgentTab = document.getElementById("btn-jump-agent-tab") as HTMLButtonElement;

// Permissions DOM refs
const inputBridgeUrl = document.getElementById("input-bridge-url") as HTMLInputElement;
const inputMcpUrl = document.getElementById("input-mcp-url") as HTMLInputElement;
const btnSaveBridge = document.getElementById("btn-save-bridge") as HTMLButtonElement;
const btnCopyMcp = document.getElementById("btn-copy-mcp") as HTMLButtonElement;
const selectPermMode = document.getElementById("select-perm-mode") as HTMLSelectElement;
const checkAllowJs = document.getElementById("check-allow-js") as HTMLInputElement;
const textareaAllowlist = document.getElementById("textarea-allowlist") as HTMLTextAreaElement;
const textareaDenylist = document.getElementById("textarea-denylist") as HTMLTextAreaElement;
const btnAddCurrentAllow = document.getElementById("btn-add-current-allow") as HTMLButtonElement;
const btnAddCurrentDeny = document.getElementById("btn-add-current-deny") as HTMLButtonElement;
const btnSavePerms = document.getElementById("btn-save-perms") as HTMLButtonElement;
const permSavedMsg = document.getElementById("perm-saved-msg")!;

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMarkdownLite(md: string): string {
  const escaped = escapeHtml(md);
  const withCodeBlocks = escaped.replace(/```(\w*)\n([\s\S]*?)```/g, (_m, _lang, code) => {
    return `<pre><code>${code.trimEnd()}</code></pre>`;
  });
  return withCodeBlocks
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br />");
}

function updateStatusUI(): void {
  offlineBanner.classList.toggle("hidden", bridgeOnline);
  statusDot.classList.remove("connected", "paused", "offline");

  if (!bridgeOnline) {
    statusDot.classList.add("offline");
    statusText.textContent = "Bridge offline";
  } else if (isPaused) {
    statusDot.classList.add("paused");
    statusText.textContent = "Pausado pelo usuário";
  } else if (extensionConnected) {
    statusDot.classList.add("connected");
    statusText.textContent = "Conectado ao Chrome • MCP ativo";
  } else {
    statusDot.classList.add("paused");
    statusText.textContent = "Bridge online • aguardando extensão";
  }

  pauseLabel.textContent = isPaused ? "Retomar" : "Pausar";
  btnPause.classList.toggle("paused-active", isPaused);

  const active = currentTabs.find((t) => t.active);
  if (active) {
    activeTabPill.textContent = `Aba ativa: ${active.title || active.url}`;
    activeTabPill.title = active.url;
  } else {
    activeTabPill.textContent = "Aba ativa: nenhuma detectada";
  }

  if (activeAgentTab) {
    const tabMeta = currentTabs.find((t) => t.id === activeAgentTab!.tabId);
    agentTabBar.classList.remove("hidden");
    agentTabTitle.textContent = `▸ ${tabMeta?.title || activeAgentTab.title || `Aba #${activeAgentTab.tabId}`}`;
    agentTabAction.textContent = activeAgentTab.label;
  } else {
    agentTabBar.classList.add("hidden");
  }
}

function renderTabs(): void {
  tabsCount.textContent = String(currentTabs.length);
  if (currentTabs.length === 0) {
    tabsList.innerHTML = `<div class="muted-empty">Nenhuma aba sincronizada.</div>`;
    return;
  }

  tabsList.innerHTML = currentTabs
    .map(
      (t) => `
      <div class="card-item">
        <div class="card-item-row">
          <div class="card-title">${escapeHtml(t.title || "(sem título)")}</div>
          ${t.active ? `<span class="pill-status done">Ativa</span>` : `<span class="card-sub">#${t.id}</span>`}
        </div>
        <div class="card-sub">${escapeHtml(t.url)}</div>
      </div>`,
    )
    .join("");
}

function renderActionLogs(): void {
  activityCount.textContent = String(actionLogs.length);
  if (actionLogs.length === 0) {
    actionsList.innerHTML = `<div class="muted-empty">Nenhuma ação executada ainda.</div>`;
    return;
  }

  actionsList.innerHTML = actionLogs
    .slice(0, 40)
    .map((entry) => {
      const time = new Date(entry.timestamp).toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const dur = entry.durationMs !== undefined ? ` • ${entry.durationMs}ms` : "";
      return `
        <div class="card-item">
          <div class="card-item-row">
            <div class="card-title">${escapeHtml(entry.summary)}</div>
            <span class="pill-status ${entry.status}">${entry.status}</span>
          </div>
          <div class="card-sub">${time}${dur}${entry.error ? ` • ${escapeHtml(entry.error)}` : ""}</div>
        </div>
      `;
    })
    .join("");
}

function applyPermissionsToForm(cfg: PermissionConfig): void {
  selectPermMode.value = cfg.mode;
  checkAllowJs.checked = cfg.allowJsEval;
  textareaAllowlist.value = cfg.allowlist.join("\n");
  textareaDenylist.value = cfg.denylist.join("\n");
  isPaused = cfg.paused;
  updateStatusUI();
}

function setGeneratingState(generating: boolean): void {
  btnSend.classList.toggle("hidden", generating);
  btnStopChat.classList.toggle("hidden", !generating);
  promptInput.disabled = generating;
}

function appendUserMessage(text: string): void {
  emptyState.classList.add("hidden");
  const el = document.createElement("div");
  el.className = "msg user";
  el.textContent = text;
  chatMessages.appendChild(el);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function ensureAssistantBubble(): HTMLDivElement {
  if (!activeAssistantEl) {
    emptyState.classList.add("hidden");
    const el = document.createElement("div");
    el.className = "msg assistant";
    el.innerHTML = `<div class="tool-pills"></div><div class="msg-body"><em>Pensando...</em></div>`;
    chatMessages.appendChild(el);
    activeAssistantEl = el;
  }
  return activeAssistantEl;
}

function updateAssistantBubble(): void {
  const bubble = ensureAssistantBubble();
  const toolsEl = bubble.querySelector(".tool-pills")!;
  const bodyEl = bubble.querySelector(".msg-body")!;

  toolsEl.innerHTML = Array.from(activeToolsMap.values())
    .map((t) => `<span class="tool-pill">⚡ ${escapeHtml(t.name)} (${escapeHtml(t.state)})</span>`)
    .join("");

  if (activeAssistantText) {
    bodyEl.innerHTML = renderMarkdownLite(activeAssistantText);
  }
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

async function fetchInitialData(): Promise<void> {
  try {
    const res = await fetch(`${bridgeHttpUrl}/api/status`);
    if (!res.ok) throw new Error("offline");
    const data = (await res.json()) as {
      extensionConnected: boolean;
      paused: boolean;
      mcpUrl: string;
      tabs: TabInfo[];
      permissions: PermissionConfig;
      actions: ActionLogEntry[];
    };

    bridgeOnline = true;
    extensionConnected = data.extensionConnected;
    isPaused = data.paused;
    currentTabs = data.tabs ?? [];
    actionLogs = data.actions ?? [];
    inputMcpUrl.value = data.mcpUrl;
    applyPermissionsToForm(data.permissions);
    renderTabs();
    renderActionLogs();
    updateStatusUI();

    const modelsRes = await fetch(`${bridgeHttpUrl}/api/models`);
    if (modelsRes.ok) {
      const { models } = (await modelsRes.json()) as { models: ModelOption[] };
      modelSelect.innerHTML = models
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
        .join("");
    }
  } catch {
    bridgeOnline = false;
    extensionConnected = false;
    updateStatusUI();
  }
}

function connectSidePanelWs(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const wsUrl = bridgeHttpUrl.replace(/^http/, "ws").replace(/\/$/, "") + "/ws/sidepanel";
  try {
    const socket = new WebSocket(wsUrl);
    ws = socket;

    socket.onopen = () => {
      bridgeOnline = true;
      void fetchInitialData();
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as SidePanelStreamEvent;
        handleStreamEvent(msg);
      } catch {
        // ignore
      }
    };

    socket.onclose = () => {
      if (ws === socket) ws = null;
      bridgeOnline = false;
      updateStatusUI();
      setTimeout(connectSidePanelWs, 2500);
    };

    socket.onerror = () => {
      try {
        socket.close();
      } catch {
        // ignore
      }
    };
  } catch {
    setTimeout(connectSidePanelWs, 2500);
  }
}

function handleStreamEvent(ev: SidePanelStreamEvent): void {
  switch (ev.type) {
    case "status":
      bridgeOnline = true;
      extensionConnected = ev.extensionConnected;
      isPaused = ev.paused;
      currentTabs = ev.tabs ?? [];
      if ("activeAgentTab" in ev) {
        activeAgentTab = ev.activeAgentTab ?? null;
      }
      inputMcpUrl.value = ev.mcpUrl;
      renderTabs();
      updateStatusUI();
      break;

    case "permissions_updated":
      applyPermissionsToForm(ev.config);
      void chrome.runtime.sendMessage({ type: "jarvis_set_paused", paused: ev.config.paused });
      break;

    case "action_log": {
      const idx = actionLogs.findIndex((a) => a.id === ev.entry.id);
      if (idx >= 0) actionLogs[idx] = ev.entry;
      else actionLogs.unshift(ev.entry);
      renderActionLogs();
      break;
    }

    case "chat_init":
      if (ev.requestId === activeRequestId && ev.conversationId) {
        currentConversationId = ev.conversationId;
      }
      break;

    case "chat_delta":
      if (ev.requestId === activeRequestId) {
        activeAssistantText += ev.text;
        updateAssistantBubble();
      }
      break;

    case "chat_tool":
      if (ev.requestId === activeRequestId) {
        activeToolsMap.set(ev.stepIndex, { name: ev.toolName, state: ev.state });
        updateAssistantBubble();
      }
      break;

    case "chat_done":
      if (ev.requestId === activeRequestId) {
        if (ev.conversationId) currentConversationId = ev.conversationId;
        const bubble = ensureAssistantBubble();
        if (ev.error) {
          bubble.classList.add("error");
          bubble.querySelector(".msg-body")!.textContent = ev.error;
        } else if (!activeAssistantText && ev.response) {
          activeAssistantText = ev.response;
          updateAssistantBubble();
        }
        activeRequestId = null;
        activeAssistantEl = null;
        activeAssistantText = "";
        activeToolsMap.clear();
        setGeneratingState(false);
      }
      break;
  }
}

async function sendPrompt(customPrompt?: string): Promise<void> {
  const prompt = (customPrompt ?? promptInput.value).trim();
  if (!prompt || activeRequestId) return;

  if (!bridgeOnline) {
    offlineBanner.classList.remove("hidden");
    return;
  }

  promptInput.value = "";
  appendUserMessage(prompt);
  activeAssistantEl = null;
  activeAssistantText = "";
  activeToolsMap.clear();
  setGeneratingState(true);
  ensureAssistantBubble();

  try {
    const activeTab = currentTabs.find((t) => t.active);
    const res = await fetch(`${bridgeHttpUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        conversationId: currentConversationId,
        model: modelSelect.value || undefined,
        includeActiveTab: toggleActiveTab.checked,
        tabId: activeTab?.id,
      }),
    });

    const data = (await res.json()) as { requestId?: string; error?: string };
    if (!res.ok || !data.requestId) {
      throw new Error(data.error || "Não foi possível iniciar o chat.");
    }
    activeRequestId = data.requestId;
  } catch (err) {
    const bubble = ensureAssistantBubble();
    bubble.classList.add("error");
    bubble.querySelector(".msg-body")!.textContent =
      err instanceof Error ? err.message : "Erro ao enviar mensagem.";
    activeRequestId = null;
    activeAssistantEl = null;
    setGeneratingState(false);
  }
}

// Navigation tabs
document.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`view-${tab}`)?.classList.add("active");
    if (tab === "activity") {
      void fetchMediaForActiveTab();
    }
  });
});

// Quick prompt chips
document.querySelectorAll<HTMLButtonElement>(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    const p = chip.dataset.prompt;
    if (p) void sendPrompt(p);
  });
});

btnSend.addEventListener("click", () => void sendPrompt());

promptInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    void sendPrompt();
  }
});

btnStopChat.addEventListener("click", async () => {
  if (!activeRequestId) return;
  await fetch(`${bridgeHttpUrl}/api/chat/${encodeURIComponent(activeRequestId)}/abort`, {
    method: "POST",
  }).catch(() => {});
});

btnNewChat.addEventListener("click", () => {
  currentConversationId = undefined;
  activeRequestId = null;
  activeAssistantEl = null;
  activeAssistantText = "";
  activeToolsMap.clear();
  chatMessages.querySelectorAll(".msg").forEach((n) => n.remove());
  emptyState.classList.remove("hidden");
  setGeneratingState(false);
});

btnPause.addEventListener("click", async () => {
  try {
    const res = await fetch(`${bridgeHttpUrl}/api/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused: !isPaused }),
    });
    if (res.ok) {
      const cfg = (await res.json()) as PermissionConfig;
      applyPermissionsToForm(cfg);
      void chrome.runtime.sendMessage({ type: "jarvis_set_paused", paused: cfg.paused });
    }
  } catch {
    // ignore
  }
});

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function fetchMediaForActiveTab(): Promise<void> {
  if (!bridgeOnline) return;
  try {
    const res = await fetch(`${bridgeHttpUrl}/api/media`);
    if (!res.ok) return;
    const data = (await res.json()) as {
      items?: MediaItem[];
      drmDetectedOnPage?: boolean;
    };
    renderMediaList(data.items ?? []);
  } catch {
    // ignore
  }
}

function renderMediaList(items: MediaItem[]): void {
  mediaCount.textContent = String(items.length);
  if (items.length === 0) {
    mediaList.innerHTML = `<div class="muted-empty">Nenhum vídeo detectado ainda. Dê play no vídeo na aba ativa e clique em "Detectar".</div>`;
    return;
  }

  mediaList.innerHTML = "";
  const pairedAudio = items.find((i) => !i.drmProtected && i.kind === "direct" && i.trackType === "audio");

  for (const item of items) {
    const card = document.createElement("div");
    card.className = "card-item";

    const sizeStr = formatBytes(item.sizeBytes);
    const trackLabel = item.trackType === "audio" ? "ÁUDIO" : item.trackType === "video" ? "VÍDEO" : "";
    const badgeText = item.drmProtected ? "DRM" : trackLabel || item.kind.toUpperCase();
    const badgeClass = item.drmProtected ? "blocked" : item.kind === "blob" ? "running" : "done";

    const row = document.createElement("div");
    row.className = "card-item-row";

    const title = document.createElement("div");
    title.className = "card-title";
    title.textContent = `${item.mimeType || item.kind}${sizeStr ? ` • ${sizeStr}` : ""}`;

    const pill = document.createElement("span");
    pill.className = `pill-status ${badgeClass}`;
    pill.textContent = badgeText;

    row.append(title, pill);

    const urlSub = document.createElement("div");
    urlSub.className = "card-sub";
    urlSub.textContent = item.url;
    urlSub.title = item.url;

    const actionRow = document.createElement("div");
    actionRow.className = "card-item-row";
    actionRow.style.marginTop = "4px";

    const statusMsg = document.createElement("span");
    statusMsg.className = "card-sub";
    statusMsg.textContent = item.drmProtected
      ? "Protegido por DRM (não suportado)"
      : item.kind === "blob"
        ? "Buffer blob: (use entrada HLS/Direct)"
        : item.source === "network"
          ? "Capturado via Network"
          : "Elemento <video>";

    actionRow.appendChild(statusMsg);

    if (!item.drmProtected && item.kind !== "blob") {
      const shouldMuxAudio = item.trackType === "video" && Boolean(pairedAudio);
      const btn = document.createElement("button");
      btn.className = "ghost-btn";
      btn.textContent =
        item.kind === "hls"
          ? "Baixar HLS (.mp4)"
          : shouldMuxAudio
            ? "Baixar Vídeo + Áudio"
            : "Baixar";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        btn.textContent = "Baixando...";
        try {
          const res = await fetch(`${bridgeHttpUrl}/api/media/download`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              url: item.url,
              audioUrl: shouldMuxAudio ? pairedAudio?.url : undefined,
              kind: item.kind,
              filename: item.pageTitle || undefined,
              referer: item.referer,
              drmProtected: item.drmProtected,
            }),
          });
          const data = (await res.json()) as { ok?: boolean; error?: string; outputPath?: string; filename?: string };
          if (!res.ok || data.error) {
            throw new Error(data.error || "Falha no download");
          }
          btn.textContent = "Salvo ✓";
          statusMsg.textContent = data.outputPath || data.filename || "Download iniciado no Chrome";
        } catch (err) {
          btn.textContent = "Erro";
          statusMsg.textContent = err instanceof Error ? err.message : "Erro ao baixar";
        } finally {
          setTimeout(() => {
            btn.disabled = false;
            if (btn.textContent === "Erro") btn.textContent = "Tentar novamente";
          }, 2500);
        }
      });
      actionRow.appendChild(btn);
    }

    card.append(row, urlSub, actionRow);
    mediaList.appendChild(card);
  }
}

btnRefreshMedia.addEventListener("click", () => void fetchMediaForActiveTab());

btnJumpAgentTab.addEventListener("click", async () => {
  if (!activeAgentTab) return;
  try {
    await chrome.tabs.update(activeAgentTab.tabId, { active: true });
  } catch {
    // ignore if tab closed
  }
});

btnRefreshTabs.addEventListener("click", async () => {
  try {
    const res = await fetch(`${bridgeHttpUrl}/api/tabs`);
    if (res.ok) {
      const data = (await res.json()) as { tabs: TabInfo[] };
      currentTabs = data.tabs ?? [];
      renderTabs();
      updateStatusUI();
    }
  } catch {
    // ignore
  }
});

btnSaveBridge.addEventListener("click", async () => {
  const next = inputBridgeUrl.value.trim().replace(/\/$/, "");
  if (!next) return;
  bridgeHttpUrl = next;
  await chrome.storage.local.set({ [STORAGE_BRIDGE_URL_KEY]: bridgeHttpUrl });
  void chrome.runtime.sendMessage({ type: "jarvis_reconnect_bridge", bridgeHttpUrl });
  if (ws) ws.close();
  connectSidePanelWs();
});

btnCopyMcp.addEventListener("click", async () => {
  await navigator.clipboard.writeText(inputMcpUrl.value);
  btnCopyMcp.textContent = "Copiado ✓";
  setTimeout(() => (btnCopyMcp.textContent = "Copiar"), 1500);
});

function appendHostToTextarea(textarea: HTMLTextAreaElement): void {
  const active = currentTabs.find((t) => t.active);
  if (!active?.url) return;
  try {
    const host = new URL(active.url).hostname;
    const lines = textarea.value
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.includes(host)) {
      lines.push(host);
      textarea.value = lines.join("\n");
    }
  } catch {
    // ignore
  }
}

btnAddCurrentAllow.addEventListener("click", () => appendHostToTextarea(textareaAllowlist));
btnAddCurrentDeny.addEventListener("click", () => appendHostToTextarea(textareaDenylist));

btnSavePerms.addEventListener("click", async () => {
  const allowlist = textareaAllowlist.value
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const denylist = textareaDenylist.value
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

  try {
    const res = await fetch(`${bridgeHttpUrl}/api/permissions`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: selectPermMode.value,
        allowJsEval: checkAllowJs.checked,
        allowlist,
        denylist,
      }),
    });
    if (res.ok) {
      permSavedMsg.textContent = "Salvo ✓";
      setTimeout(() => (permSavedMsg.textContent = ""), 2000);
    }
  } catch {
    permSavedMsg.textContent = "Bridge offline";
  }
});

// Boot
async function init(): Promise<void> {
  const stored = await chrome.storage.local.get([STORAGE_BRIDGE_URL_KEY]);
  if (typeof stored[STORAGE_BRIDGE_URL_KEY] === "string" && stored[STORAGE_BRIDGE_URL_KEY]) {
    bridgeHttpUrl = stored[STORAGE_BRIDGE_URL_KEY];
  }
  inputBridgeUrl.value = bridgeHttpUrl;
  await fetchInitialData();
  connectSidePanelWs();
}

void init();
