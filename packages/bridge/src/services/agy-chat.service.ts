import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatMessageRequest, PageSnapshot } from "@antigravity-chrome/shared";
import type { ChromeHubService } from "./chrome-hub.service.js";

export interface ModelOption {
  id: string;
  label: string;
}

const FALLBACK_MODELS: ModelOption[] = [
  { id: "gemini-3.8-flash-medium", label: "Gemini 3.8 Flash (Medium)" },
  { id: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)" },
  { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
  { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
];

function findAgyBinary(): string | null {
  const candidates = [
    process.env.AGY_BIN,
    path.join(os.homedir(), ".local", "bin", "agy"),
    "/usr/local/bin/agy",
    "/opt/homebrew/bin/agy",
  ].filter(Boolean) as string[];

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }

  try {
    const resolved = execFileSync("which", ["agy"], { encoding: "utf8" }).trim();
    if (resolved) return resolved;
  } catch {
    // not found in PATH
  }
  return null;
}

export class AgyChatService {
  private readonly agyBin: string | null;
  private activeProcesses = new Map<string, ChildProcess>();
  private cachedModels: { at: number; items: ModelOption[] } | null = null;

  constructor(private readonly hub: ChromeHubService) {
    this.agyBin = findAgyBinary();
  }

  isAvailable(): boolean {
    return this.agyBin !== null;
  }

  async listModels(): Promise<ModelOption[]> {
    if (this.cachedModels && Date.now() - this.cachedModels.at < 5 * 60_000) {
      return this.cachedModels.items;
    }

    if (!this.agyBin) return FALLBACK_MODELS;

    try {
      const output = await new Promise<string>((resolve, reject) => {
        const proc = spawn(this.agyBin!, ["models"], { stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        proc.stdout.on("data", (d) => (out += d.toString()));
        proc.on("error", reject);
        proc.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`exit ${code}`))));
        setTimeout(() => {
          proc.kill("SIGTERM");
          reject(new Error("timeout"));
        }, 8000);
      });

      const items: ModelOption[] = [];
      for (const line of output.split(/\r?\n/)) {
        const parts = line.split("\t");
        if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
          items.push({ id: parts[0].trim(), label: parts[1].trim() });
        }
      }

      if (items.length > 0) {
        this.cachedModels = { at: Date.now(), items };
        return items;
      }
    } catch {
      // use fallback
    }

    return FALLBACK_MODELS;
  }

  abortChat(requestId: string): boolean {
    const proc = this.activeProcesses.get(requestId);
    if (!proc) return false;
    proc.kill("SIGTERM");
    this.activeProcesses.delete(requestId);
    this.hub.broadcastSidePanelEvent({
      type: "chat_done",
      requestId,
      error: "Execução interrompida pelo usuário.",
    });
    return true;
  }

  async startChat(req: ChatMessageRequest): Promise<{ requestId: string }> {
    const requestId = crypto.randomUUID();

    if (!this.agyBin) {
      setTimeout(() => {
        this.hub.broadcastSidePanelEvent({
          type: "chat_done",
          requestId,
          error:
            "CLI 'agy' não encontrada nesta máquina. Instale a Antigravity CLI ou defina a variável AGY_BIN.",
        });
      }, 20);
      return { requestId };
    }

    void this.runChatTurn(requestId, req);
    return { requestId };
  }

  private async buildPromptWithChromeContext(req: ChatMessageRequest): Promise<string> {
    const sections: string[] = [
      "Você está rodando dentro da extensão 'Antigravity in Chrome' (Side Panel do Google Chrome real do usuário).",
      "Quando precisar inspecionar ou agir no navegador do usuário, use as ferramentas MCP do servidor `antigravity-chrome` (chrome_list_tabs, chrome_read_page, chrome_click, chrome_type, chrome_navigate, chrome_screenshot, chrome_get_console_logs, chrome_get_network_requests, etc.).",
      "Responda de forma clara, direta e no mesmo idioma do usuário.",
    ];

    if (req.includeActiveTab && this.hub.isExtensionConnected()) {
      try {
        const snap = await this.hub.invokeChrome<PageSnapshot>("read_page", {
          tabId: req.tabId,
          maxElements: 100,
          includeText: true,
        });

        const elementLines = snap.elements
          .slice(0, 60)
          .map((el) => {
            const label = (el.ariaLabel || el.text || el.placeholder || "").replace(/\s+/g, " ").trim().slice(0, 80);
            return `[${el.ref}] <${el.tag}${el.type ? ` type=${el.type}` : ""}> ${label}`;
          })
          .join("\n");

        sections.push(
          "--- CONTEXTO DA ABA ATIVA NO CHROME ---",
          `Tab ID: ${snap.tabId}`,
          `Título: ${snap.title}`,
          `URL: ${snap.url}`,
          "Principais elementos interativos:",
          elementLines || "(nenhum elemento interativo encontrado)",
          "Trecho do texto visível:",
          snap.text.slice(0, 4500),
          "--- FIM DO CONTEXTO DA ABA ---",
        );
      } catch {
        const active = this.hub.getCachedTabs().find((t) => t.active);
        if (active) {
          sections.push(`Aba ativa no Chrome: Tab ${active.id} — "${active.title}" (${active.url})`);
        }
      }
    }

    sections.push(`Pedido do usuário:\n${req.prompt}`);
    return sections.join("\n\n");
  }

  private async runChatTurn(requestId: string, req: ChatMessageRequest): Promise<void> {
    const prompt = await this.buildPromptWithChromeContext(req);

    const args: string[] = [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--disable-slash-commands",
      "--mode",
      "auto",
    ];

    if (req.conversationId) {
      args.push("--conversation", req.conversationId);
    }
    if (req.model) {
      args.push("--model", req.model);
    }

    const cwd = req.workspaceDir && fs.existsSync(req.workspaceDir) ? req.workspaceDir : os.homedir();

    const proc = spawn(this.agyBin!, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env },
    });

    this.activeProcesses.set(requestId, proc);

    let buffer = "";
    let stderrText = "";
    let lastConversationId = req.conversationId;
    let emittedDone = false;

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const payload = JSON.parse(trimmed) as Record<string, unknown>;
        const eventType = String(payload.event ?? "");

        if (eventType === "init") {
          const cid = String(payload.conversation_id ?? "");
          if (cid) lastConversationId = cid;
          const initObj = (payload.init ?? {}) as Record<string, unknown>;
          this.hub.broadcastSidePanelEvent({
            type: "chat_init",
            requestId,
            conversationId: cid,
            model: typeof initObj.model === "string" ? initObj.model : req.model,
          });
          return;
        }

        if (eventType === "step_update") {
          const step = (payload.step_update ?? {}) as Record<string, unknown>;
          if (typeof step.conversation_id === "string" && step.conversation_id) {
            lastConversationId = step.conversation_id;
          }

          if (typeof step.text_delta === "string" && step.text_delta.length > 0) {
            this.hub.broadcastSidePanelEvent({
              type: "chat_delta",
              requestId,
              text: step.text_delta,
            });
          }

          const stepType = String(step.step_type ?? "");
          if (stepType && stepType !== "user_input" && stepType !== "agent_response") {
            const toolName = String(step.tool_name ?? step.name ?? stepType);
            this.hub.broadcastSidePanelEvent({
              type: "chat_tool",
              requestId,
              stepIndex: Number(step.step_index ?? 0),
              toolName,
              state: String(step.state ?? "RUNNING"),
              detail: typeof step.summary === "string" ? step.summary : undefined,
            });
          }
          return;
        }

        if (eventType === "result") {
          const result = (payload.result ?? {}) as Record<string, unknown>;
          emittedDone = true;
          this.hub.broadcastSidePanelEvent({
            type: "chat_done",
            requestId,
            conversationId: String(result.conversation_id ?? lastConversationId ?? ""),
            response: typeof result.response === "string" ? result.response : undefined,
            durationSeconds:
              typeof result.duration_seconds === "number" ? result.duration_seconds : undefined,
            error:
              result.status && result.status !== "SUCCESS"
                ? String(result.error ?? `Status: ${result.status}`)
                : undefined,
          });
        }
      } catch {
        // Non-JSON status lines from CLI are ignored
      }
    };

    proc.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) handleLine(line);
    });

    proc.stderr.on("data", (chunk: Buffer) => {
      stderrText += chunk.toString("utf8");
    });

    proc.on("error", (err) => {
      this.activeProcesses.delete(requestId);
      if (!emittedDone) {
        emittedDone = true;
        this.hub.broadcastSidePanelEvent({
          type: "chat_done",
          requestId,
          conversationId: lastConversationId,
          error: `Falha ao executar agy: ${err.message}`,
        });
      }
    });

    proc.on("close", (code) => {
      if (buffer.trim()) handleLine(buffer);
      this.activeProcesses.delete(requestId);
      if (!emittedDone) {
        emittedDone = true;
        this.hub.broadcastSidePanelEvent({
          type: "chat_done",
          requestId,
          conversationId: lastConversationId,
          error:
            code === 0
              ? undefined
              : `agy encerrou com código ${code}${stderrText ? `: ${stderrText.trim().slice(0, 300)}` : ""}`,
        });
      }
    });
  }
}
