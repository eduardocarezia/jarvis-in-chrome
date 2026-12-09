# Antigravity in Chrome

Extensão para Google Chrome (Manifest V3) no estilo **Claude in Chrome**, feita para o **Google Antigravity**.

Ela roda direto no seu **perfil real do Google Chrome** — usando seus logins, cookies, sessões autenticadas e cache já existentes — sem precisar abrir `chrome://inspect/#remote-debugging` nem copiar perfis.

---

## O que ela faz

1. **Side Panel com Chat do Antigravity dentro do Chrome**
   - Converse com o Antigravity olhando para a aba atual (com contexto automático do título, URL, texto e elementos interativos da página).
   - Escolha o modelo (`agy models`), acompanhe as ferramentas executadas em tempo real e interrompa a qualquer momento.
2. **Ponte MCP para o Antigravity App, IDE e CLI (`http://127.0.0.1:47821/mcp`)**
   - Expõe **23 ferramentas MCP** para qualquer agente do Antigravity ler e controlar o seu Chrome real:
     - Abas: `chrome_list_tabs`, `chrome_get_active_tab`, `chrome_new_tab`, `chrome_close_tab`, `chrome_switch_tab`
     - Navegação: `chrome_navigate`, `chrome_go_back`, `chrome_go_forward`, `chrome_reload`, `chrome_wait_for`
     - Leitura e ação: `chrome_read_page` (sistema de referências `[ref_1]`, `[ref_2]`...), `chrome_click`, `chrome_type`, `chrome_press_key`, `chrome_hover`, `chrome_scroll`, `chrome_select_option`, `chrome_upload_file` (arquivos grandes direto do disco via CDP `DOM.setFileInputFiles`)
     - Mídia e vídeos (sem DRM): `chrome_list_media` (captura passiva via `webRequest` + DOM `<video>`) e `chrome_download_media` (`chrome.downloads` para vídeos diretos via HTTPS/HSTS + `ffmpeg` para remux de HLS `.m3u8` não criptografados em `~/Downloads/antigravity-media`)
     - Inspeção visual e debug: `chrome_screenshot` (retorna imagem real ao modelo), `chrome_get_console_logs`, `chrome_get_network_requests`, `chrome_evaluate_js`
3. **Overlay visual e segurança estilo Claude in Chrome**
   - Borda luminosa na aba enquanto o agente age + pílula flutuante com botão **Parar** (assume controle imediato).
   - Aba **Atividade** com log ao vivo de cada ação e abas conectadas.
   - Aba **Permissões** com política de domínios (**Permitir todos** vs **Allowlist**), **Denylist**, bloqueio automático de `chrome://` e toggle para `evaluate_js`.

---

## Arquitetura

```text
packages/
├── shared/     # Protocolo e tipos TypeScript (RPC, eventos, permissões)
├── bridge/     # Servidor local (127.0.0.1:47821): WebSocket + Streamable HTTP MCP + Chat via `agy`
└── extension/  # Extensão Chrome MV3 (Service Worker, CDP/DOM Controller, Overlay, Side Panel)
```

---

## Instalação rápida (3 passos)

### 1. Compilar e iniciar o Bridge local

```bash
cd /Users/eduardocarezia/Applications/Apps/antigravity-in-chrome
npm install
npm run build
npm start
```

O bridge vai subir em `http://127.0.0.1:47821` (MCP em `http://127.0.0.1:47821/mcp`).

### 2. Carregar a extensão no Google Chrome

1. Abra `chrome://extensions` no seu Google Chrome (com o perfil onde estão seus logins/cookies).
2. Ative **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** (*Load unpacked*).
4. Selecione a pasta:
   ```text
   /Users/eduardocarezia/Applications/Apps/antigravity-in-chrome/packages/extension/dist
   ```
5. Fixe o ícone **Antigravity in Chrome** na barra do Chrome e clique nele para abrir o **Side Panel**.
   - Quando conectado ao bridge, o ícone exibe o badge verde **`ON`**.

### 3. Registrar o servidor MCP no Antigravity

Execute o script de 1 comando:

```bash
chmod +x scripts/setup-mcp.sh
./scripts/setup-mcp.sh
```

Isso registra `antigravity-chrome` apontando para `http://127.0.0.1:47821/mcp` (globalmente para Antigravity App, IDE e CLI).

Se preferir adicionar manualmente em `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "antigravity-chrome": {
      "serverUrl": "http://127.0.0.1:47821/mcp"
    }
  }
}
```

> **Modo `stdio` alternativo:** se quiser conectar via `stdio` em vez de HTTP, use:
> `node /Users/eduardocarezia/Applications/Apps/antigravity-in-chrome/packages/bridge/dist/mcp-stdio.js`
> (o bridge continua precisando estar rodando via `npm start`).

---

## Comandos úteis

```bash
npm run build      # Compila shared, bridge e extension/dist
npm run typecheck  # Checa tipos TypeScript em todos os pacotes
npm test           # Roda testes de permissões, WebSocket e MCP
npm start          # Inicia o bridge local
```
