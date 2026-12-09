#!/usr/bin/env bash
set -euo pipefail

LABEL="com.antigravity.chrome-bridge"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
UID_NUM="$(id -u)"
ACTION="${1:-status}"

mkdir -p "$HOME/.antigravity-in-chrome"

case "$ACTION" in
  install)
    launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null || true
    sleep 1
    launchctl bootstrap "gui/$UID_NUM" "$PLIST"
    launchctl kickstart -k "gui/$UID_NUM/$LABEL"
    echo "✓ Serviço $LABEL instalado e iniciado via launchd."
    ;;
  restart)
    if launchctl print "gui/$UID_NUM/$LABEL" >/dev/null 2>&1; then
      launchctl kickstart -k "gui/$UID_NUM/$LABEL"
    else
      launchctl bootstrap "gui/$UID_NUM" "$PLIST"
      launchctl kickstart -k "gui/$UID_NUM/$LABEL"
    fi
    echo "✓ Serviço $LABEL reiniciado via launchd."
    ;;
  uninstall|stop)
    launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null || true
    echo "✓ Serviço $LABEL descarregado."
    ;;
  status)
    launchctl print "gui/$UID_NUM/$LABEL" | head -n 30
    echo ""
    curl -sS http://127.0.0.1:47821/health || echo "Bridge offline"
    echo ""
    ;;
  logs)
    tail -n 50 "$HOME/.antigravity-in-chrome/bridge.log" "$HOME/.antigravity-in-chrome/bridge.error.log"
    ;;
  *)
    echo "Uso: $0 {install|restart|uninstall|status|logs}"
    exit 1
    ;;
esac
