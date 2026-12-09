#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT, type ChromeActionName } from "@antigravity-chrome/shared";
import { createChromeMcpServer } from "./services/mcp-tools.service.js";
import type { ChromeHubService } from "./services/chrome-hub.service.js";

const host = process.env.BRIDGE_HOST || DEFAULT_BRIDGE_HOST;
const port = Number(process.env.BRIDGE_PORT || DEFAULT_BRIDGE_PORT);
const baseUrl = `http://${host}:${port}`;

const proxyHub = {
  async invokeChrome<T = unknown>(
    action: ChromeActionName,
    params: Record<string, unknown> = {},
    timeoutMs = 35_000,
  ): Promise<T> {
    const res = await fetch(`${baseUrl}/api/rpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, params, timeoutMs }),
    });

    const data = (await res.json()) as { ok?: boolean; result?: T; error?: string };
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Falha ao chamar bridge (${res.status}). Verifique se o bridge está rodando em ${baseUrl}.`);
    }
    return data.result as T;
  },
} as unknown as ChromeHubService;

async function main() {
  const server = createChromeMcpServer(proxyHub);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Erro no servidor MCP stdio:", err);
  process.exit(1);
});
