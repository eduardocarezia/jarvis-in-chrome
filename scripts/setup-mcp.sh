#!/usr/bin/env bash
set -euo pipefail

BRIDGE_URL="${1:-http://127.0.0.1:47821/mcp}"
SERVER_NAME="antigravity-chrome"

echo "Configurando MCP '$SERVER_NAME' -> $BRIDGE_URL"

if command -v agy >/dev/null 2>&1; then
  agy mcp add --type http "$SERVER_NAME" "$BRIDGE_URL"
  echo ""
  echo "✓ Registrado com sucesso via 'agy mcp add'!"
  echo "  Verifique com: agy mcp list"
else
  echo "CLI 'agy' não encontrada no PATH."
  echo "Adicione manualmente ao seu ~/.gemini/config/mcp_config.json:"
  cat <<JSON
{
  "mcpServers": {
    "$SERVER_NAME": {
      "serverUrl": "$BRIDGE_URL"
    }
  }
}
JSON
fi
