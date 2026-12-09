# Jarvis in Chrome

Extensão para Google Chrome (Manifest V3) + ponte MCP universal (`http://127.0.0.1:47821/mcp` e `stdio`) + Side Panel com a identidade visual LED do **Jarvis**, compatível com **qualquer agente ou cliente MCP** (Jarvis, Claude Code, Cursor, Antigravity, Codex, Windsurf, etc.).

Ela roda direto no seu **perfil real do Google Chrome** — usando seus logins, cookies, sessões autenticadas e cache já existentes — sem precisar abrir `chrome://inspect/#remote-debugging` nem copiar perfis.

---

## O que ela faz

1. **Ponte MCP universal para qualquer IA (`http://127.0.0.1:47821/mcp`)**
   - Expõe **23 ferramentas MCP** para qualquer agente ler e controlar o seu Chrome real:
     - Abas: `chrome_list_tabs`, `chrome_get_active_tab`, `chrome_new_tab`, `chrome_close_tab`, `chrome_switch_tab`
     - Navegação: `chrome_navigate`, `chrome_go_back`, `chrome_go_forward`, `chrome_reload`, `chrome_wait_for`
     - Leitura e ação: `chrome_read_page` (sistema de referências `[ref_1]`, `[ref_2]`...), `chrome_click`, `chrome_type`, `chrome_press_key`, `chrome_hover`, `chrome_scroll`, `chrome_select_option`, `chrome_upload_file` (arquivos grandes direto do disco via CDP `DOM.setFileInputFiles`)
     - Mídia e vídeos (sem DRM): `chrome_list_media` (captura passiva via `webRequest` + DOM `<video>`) e `chrome_download_media` (`chrome.downloads` para vídeos diretos via HTTPS/HSTS + `ffmpeg` para remux de HLS `.m3u8` não criptografados em `~/Downloads/jarvis-media`)
     - Inspeção visual e debug: `chrome_screenshot` (retorna imagem real ao modelo), `chrome_get_console_logs`, `chrome_get_network_requests`, `chrome_evaluate_js`
2. **Side Panel com identidade Jarvis**
   - Chat direto na barra lateral do Chrome (quando a CLI `agy` está disponível) olhando para a aba ativa.
   - Aba **Atividade** com detecção de vídeos/HLS, abas conectadas e log ao vivo de ações do agente.
   - Aba **Permissões** com política de domínios (**Permitir todos** vs **Allowlist**), **Denylist**, bloqueio automático de `chrome://` e toggle para `chrome_evaluate_js`.
3. **Overlay visual e segurança**
   - Borda luminosa LED ciano na aba enquanto qualquer agente age + cursor animado com badge **Jarvis** e botão **Parar** no Side Panel para assumir o controle imediatamente.

---

## Arquitetura

```text
packages/
├── shared/     # Protocolo e tipos TypeScript (RPC, eventos, permissões)
├── bridge/     # Servidor local (127.0.0.1:47821): WebSocket + Streamable HTTP MCP + Chat
└── extension/  # Extensão Chrome MV3 (Service Worker, CDP/DOM Controller, Overlay, Side Panel)
```

---

## Instalação rápida (3 passos)

### 1. Compilar e iniciar o Bridge local

```bash
git clone https://github.com/eduardocarezia/jarvis-in-chrome.git
cd jarvis-in-chrome
npm install
npm run build
npm start
```

O bridge vai subir em `http://127.0.0.1:47821` (MCP em `http://127.0.0.1:47821/mcp`).

### 2. Carregar a extensão no Google Chrome

1. Abra `chrome://extensions` no seu Google Chrome (com o perfil onde estão seus logins/cookies).
2. Ative **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** (*Load unpacked*).
4. Selecione a pasta `packages/extension/dist` dentro do repositório clonado.
5. Fixe o ícone **Jarvis in Chrome** na barra do Chrome e clique nele para abrir o **Side Panel**.
   - Quando conectado ao bridge, o ícone exibe o badge **`ON`**.

### 3. Conectar ao seu cliente MCP favorito

Adicione o servidor `jarvis-chrome` no seu cliente MCP (Jarvis, Antigravity, Claude Code, Cursor, Codex, etc.):

```json
{
  "mcpServers": {
    "jarvis-chrome": {
      "serverUrl": "http://127.0.0.1:47821/mcp"
    }
  }
}
```

Ou execute o helper:

```bash
chmod +x scripts/setup-mcp.sh
./scripts/setup-mcp.sh
```

> **Modo `stdio` alternativo:** se o cliente exigir `stdio` em vez de Streamable HTTP, use:
> `node <caminho-do-repo>/packages/bridge/dist/mcp-stdio.js`
> (o bridge continua precisando estar rodando via `npm start`).

---

## Comandos úteis

```bash
npm run build      # Compila shared, bridge e extension/dist
npm run typecheck  # Checa tipos TypeScript em todos os pacotes
npm test           # Roda testes de permissões, WebSocket e MCP
npm start          # Inicia o bridge local
```
