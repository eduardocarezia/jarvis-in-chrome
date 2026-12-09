#!/usr/bin/env bash
set -euo pipefail

BRIDGE_URL="${1:-http://127.0.0.1:47821/mcp}"
SERVER_NAME="jarvis-chrome"

echo "Configurando MCP '$SERVER_NAME' -> $BRIDGE_URL"

if command -v agy >/dev/null 2>&1; then
  agy mcp add --type http "$SERVER_NAME" "$BRIDGE_URL"
  echo ""
  echo "✓ Registrado com sucesso via 'agy mcp add'!"
  echo "  Verifique com: agy mcp list"
fi

echo ""
echo "Configuração universal para qualquer cliente MCP (Antigravity, Claude Code, Cursor, Codex, Windsurf, etc.):"
cat <<JSON
{
  "mcpServers": {
    "$SERVER_NAME": {
      "serverUrl": "$BRIDGE_URL"
    }
  }
}
JSON
