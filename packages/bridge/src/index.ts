#!/usr/bin/env node
import { DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT } from "@jarvis-chrome/shared";
import { PermissionService } from "./services/permission.service.js";
import { ChromeHubService } from "./services/chrome-hub.service.js";
import { AgyChatService } from "./services/agy-chat.service.js";
import { createBridgeServer } from "./server/http-server.js";

const host = process.env.BRIDGE_HOST || DEFAULT_BRIDGE_HOST;
const port = Number(process.env.BRIDGE_PORT || process.env.PORT || DEFAULT_BRIDGE_PORT);
const mcpUrl = `http://${host}:${port}/mcp`;

const permissions = new PermissionService();
const hub = new ChromeHubService(permissions, mcpUrl);
const chat = new AgyChatService(hub);

const bridge = createBridgeServer({ host, port, hub, permissions, chat });

async function main() {
  await bridge.start();
  console.log(`\n🚀 Jarvis in Chrome Bridge rodando em http://${host}:${port}`);
  console.log(`   • Streamable HTTP MCP:  ${mcpUrl}`);
  console.log(`   • Extension WebSocket:  ws://${host}:${port}/ws/extension`);
  console.log(`   • Side Panel WebSocket: ws://${host}:${port}/ws/sidepanel`);
  console.log(`   • Chat local (agy CLI): ${chat.isAvailable() ? "detectada ✓" : "não encontrada (MCP universal funciona normalmente com qualquer IA)"}`);
  console.log(`\nAguardando a extensão 'Jarvis in Chrome' conectar...\n`);
}

const shutdown = async () => {
  console.log("\nEncerrando Jarvis in Chrome Bridge...");
  await bridge.stop();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

main().catch((err) => {
  console.error("Erro ao iniciar bridge:", err);
  process.exit(1);
});
