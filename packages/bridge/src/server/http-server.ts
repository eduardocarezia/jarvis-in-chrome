import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { URL } from "node:url";
import { WebSocketServer } from "ws";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type {
  BridgeHealthResponse,
  ChatMessageRequest,
  ChromeActionName,
  PermissionConfig,
} from "@antigravity-chrome/shared";
import type { ChromeHubService } from "../services/chrome-hub.service.js";
import type { PermissionService } from "../services/permission.service.js";
import type { AgyChatService } from "../services/agy-chat.service.js";
import { MediaDownloadService, type DownloadMediaOptions } from "../services/media-download.service.js";
import { createChromeMcpServer } from "../services/mcp-tools.service.js";

export interface BridgeServerOptions {
  host: string;
  port: number;
  hub: ChromeHubService;
  permissions: PermissionService;
  chat: AgyChatService;
}

function setCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (
    origin &&
    (origin.startsWith("chrome-extension://") ||
      origin.startsWith("http://127.0.0.1") ||
      origin.startsWith("http://localhost"))
  ) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  } else {
    res.setHeader("Access-Control-Allow-Origin", "*");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Session-Id, Authorization");
}

async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

export function createBridgeServer(opts: BridgeServerOptions): {
  server: http.Server;
  wss: WebSocketServer;
  start: () => Promise<void>;
  stop: () => Promise<void>;
} {
  const { host, port, hub, permissions, chat } = opts;
  const mediaService = new MediaDownloadService(hub);

  const server = http.createServer(async (req, res) => {
    setCorsHeaders(req, res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", `http://${host}:${port}`);
    const pathname = url.pathname;

    try {
      // Streamable HTTP MCP endpoint
      if (pathname === "/mcp" || pathname === "/mcp/") {
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const mcpServer = createChromeMcpServer(hub, mediaService);
          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: undefined,
          });

          res.on("close", () => {
            void transport.close();
            void mcpServer.close();
          });

          await mcpServer.connect(transport);
          await transport.handleRequest(req, res, body);
          return;
        }

        if (req.method === "GET" || req.method === "DELETE") {
          sendJson(res, 405, {
            jsonrpc: "2.0",
            error: { code: -32000, message: "Stateless MCP endpoint accepts POST requests only." },
            id: null,
          });
          return;
        }
      }

      if (pathname === "/health" && req.method === "GET") {
        const health: BridgeHealthResponse = {
          ok: true,
          version: "1.0.0",
          extensionConnected: hub.isExtensionConnected(),
          paused: permissions.getConfig().paused,
          tabCount: hub.getCachedTabs().length,
          mcpUrl: hub.getMcpUrl(),
          agyAvailable: chat.isAvailable(),
        };
        sendJson(res, 200, health);
        return;
      }

      if (pathname === "/api/status" && req.method === "GET") {
        sendJson(res, 200, {
          extensionConnected: hub.isExtensionConnected(),
          paused: permissions.getConfig().paused,
          mcpUrl: hub.getMcpUrl(),
          agyAvailable: chat.isAvailable(),
          tabs: hub.getCachedTabs(),
          permissions: permissions.getConfig(),
          actions: hub.getActionLogs(),
        });
        return;
      }

      if (pathname === "/api/tabs" && req.method === "GET") {
        if (hub.isExtensionConnected()) {
          const tabs = await hub.invokeChrome("list_tabs", {}, { silent: true });
          sendJson(res, 200, { tabs });
        } else {
          sendJson(res, 200, { tabs: [] });
        }
        return;
      }

      if (pathname === "/api/actions" && req.method === "GET") {
        sendJson(res, 200, { actions: hub.getActionLogs() });
        return;
      }

      if (pathname === "/api/media" && req.method === "GET") {
        if (!hub.isExtensionConnected()) {
          sendJson(res, 200, { items: [], drmDetectedOnPage: false });
          return;
        }
        const tabIdParam = url.searchParams.get("tabId");
        const tabId = tabIdParam ? Number(tabIdParam) : undefined;
        const data = await hub.invokeChrome("list_media", tabId ? { tabId } : {}, { silent: true });
        sendJson(res, 200, data);
        return;
      }

      if (pathname === "/api/media/download" && req.method === "POST") {
        const body = await readJsonBody<DownloadMediaOptions>(req);
        if (!body.url) {
          sendJson(res, 400, { error: "Campo 'url' é obrigatório." });
          return;
        }
        const result = await mediaService.download(body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/models" && req.method === "GET") {
        const models = await chat.listModels();
        sendJson(res, 200, { models });
        return;
      }

      if (pathname === "/api/permissions" && req.method === "GET") {
        sendJson(res, 200, permissions.getConfig());
        return;
      }

      if (pathname === "/api/permissions" && req.method === "PUT") {
        const patch = await readJsonBody<Partial<PermissionConfig>>(req);
        const updated = permissions.updateConfig(patch);
        hub.broadcastPermissions(updated);
        sendJson(res, 200, updated);
        return;
      }

      if (pathname === "/api/pause" && req.method === "POST") {
        const body = await readJsonBody<{ paused?: boolean }>(req);
        const nextPaused = typeof body.paused === "boolean" ? body.paused : !permissions.getConfig().paused;
        const updated = permissions.setPaused(nextPaused);
        hub.broadcastPermissions(updated);
        sendJson(res, 200, updated);
        return;
      }

      // Internal RPC relay used by optional stdio MCP wrapper
      if (pathname === "/api/rpc" && req.method === "POST") {
        const body = await readJsonBody<{
          action: ChromeActionName;
          params?: Record<string, unknown>;
          timeoutMs?: number;
          silent?: boolean;
        }>(req);
        const result = await hub.invokeChrome(body.action, body.params ?? {}, {
          timeoutMs: body.timeoutMs,
          silent: body.silent,
        });
        sendJson(res, 200, { ok: true, result });
        return;
      }

      if (pathname === "/api/chat" && req.method === "POST") {
        const body = await readJsonBody<ChatMessageRequest>(req);
        if (!body.prompt || typeof body.prompt !== "string" || !body.prompt.trim()) {
          sendJson(res, 400, { error: "Campo 'prompt' é obrigatório." });
          return;
        }
        const started = await chat.startChat(body);
        sendJson(res, 202, started);
        return;
      }

      const abortMatch = pathname.match(/^\/api\/chat\/([^/]+)\/abort$/);
      if (abortMatch && req.method === "POST") {
        const aborted = chat.abortChat(decodeURIComponent(abortMatch[1]));
        sendJson(res, 200, { aborted });
        return;
      }

      sendJson(res, 404, { error: "Endpoint não encontrado." });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: message });
      }
    }
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://${host}:${port}`);

    if (url.pathname === "/ws/extension" || url.pathname === "/ws/sidepanel") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        if (url.pathname === "/ws/extension") {
          hub.attachExtensionSocket(ws);
        } else {
          hub.attachSidePanelSocket(ws);
        }
      });
      return;
    }

    socket.destroy();
  });

  const pingInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.ping();
      }
    }
  }, 20_000);

  return {
    server,
    wss,
    start: () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          resolve();
        });
      }),
    stop: async () => {
      clearInterval(pingInterval);
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
