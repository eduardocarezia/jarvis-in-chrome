import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PageSnapshot, TabInfo } from "@antigravity-chrome/shared";
import type { ChromeHubService } from "./chrome-hub.service.js";
import { MediaDownloadService } from "./media-download.service.js";

function okJson(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errText(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Erro: ${message}` }],
  };
}

function formatSnapshotForAgent(snap: PageSnapshot): string {
  const lines: string[] = [
    `# ${snap.title || "(sem título)"}`,
    `URL: ${snap.url}`,
    `Tab ID: ${snap.tabId} | Viewport: ${snap.viewport.width}x${snap.viewport.height} | Scroll: ${snap.viewport.scrollY}/${snap.viewport.scrollHeight}`,
    "",
    `## Elementos Interativos (${snap.elements.length})`,
  ];

  for (const el of snap.elements) {
    const attrs: string[] = [el.tag];
    if (el.role) attrs.push(`role=${el.role}`);
    if (el.type) attrs.push(`type=${el.type}`);
    if (el.name) attrs.push(`name="${el.name}"`);
    if (el.placeholder) attrs.push(`placeholder="${el.placeholder}"`);
    if (el.value) attrs.push(`value="${el.value.slice(0, 80)}"`);
    if (el.href) attrs.push(`href="${el.href.slice(0, 120)}"`);
    if (el.disabled) attrs.push("disabled");
    if (el.checked) attrs.push("checked");

    const label = el.ariaLabel || el.text || "(sem texto)";
    lines.push(
      `[${el.ref}] <${attrs.join(" ")}> "${label.replace(/\s+/g, " ").trim().slice(0, 120)}" @(${Math.round(el.rect.x)},${Math.round(el.rect.y)})`,
    );
  }

  lines.push("", "## Conteúdo Visível da Página", snap.text.slice(0, 12_000));
  return lines.join("\n");
}

export function createChromeMcpServer(hub: ChromeHubService, mediaService?: MediaDownloadService): McpServer {
  const media = mediaService ?? new MediaDownloadService(hub);
  const server = new McpServer({
    name: "antigravity-in-chrome",
    version: "1.0.0",
  });

  server.tool(
    "chrome_list_tabs",
    "Lista todas as abas abertas no Google Chrome real do usuário (com seus logins, cookies e sessões ativas).",
    {},
    async () => {
      try {
        const tabs = await hub.invokeChrome<TabInfo[]>("list_tabs");
        return okJson(tabs);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_get_active_tab",
    "Retorna informações da aba ativa atual do Google Chrome do usuário.",
    {},
    async () => {
      try {
        const tab = await hub.invokeChrome<TabInfo>("get_active_tab");
        return okJson(tab);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_new_tab",
    "Abre uma nova aba no Google Chrome do usuário em segundo plano por padrão (sem roubar o foco da guia que o usuário está usando).",
    {
      url: z.string().url().optional().describe("URL para abrir na nova aba."),
      active: z
        .boolean()
        .optional()
        .default(false)
        .describe("Se deve focar a nova aba (padrão: false para não interromper o usuário)."),
    },
    async ({ url, active }) => {
      try {
        const tab = await hub.invokeChrome<TabInfo>("new_tab", { url, active });
        return okJson(tab);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_close_tab",
    "Fecha uma aba específica do Google Chrome pelo tabId.",
    {
      tabId: z.number().int().describe("ID da aba a fechar."),
    },
    async ({ tabId }) => {
      try {
        const res = await hub.invokeChrome("close_tab", { tabId });
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_switch_tab",
    "Ativa uma aba específica do Google Chrome (evite usar sem necessidade para não roubar o foco do usuário).",
    {
      tabId: z.number().int().describe("ID da aba a focar."),
      focusWindow: z.boolean().optional().default(false).describe("Se também deve trazer a janela do Chrome para frente (padrão: false)."),
    },
    async ({ tabId, focusWindow }) => {
      try {
        const res = await hub.invokeChrome("switch_tab", { tabId, focusWindow });
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_navigate",
    "Navega uma aba (ou a aba ativa) para uma URL e aguarda o carregamento.",
    {
      url: z.string().url().describe("URL completa (https://... ou http://localhost:...)."),
      tabId: z.number().int().optional().describe("ID da aba alvo. Se omitido, usa a aba ativa."),
    },
    async ({ url, tabId }) => {
      try {
        const res = await hub.invokeChrome("navigate", { url, tabId });
        return okJson(res);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_go_back",
    "Volta uma página no histórico da aba.",
    {
      tabId: z.number().int().optional(),
    },
    async ({ tabId }) => {
      try {
        return okJson(await hub.invokeChrome("go_back", { tabId }));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_go_forward",
    "Avança uma página no histórico da aba.",
    {
      tabId: z.number().int().optional(),
    },
    async ({ tabId }) => {
      try {
        return okJson(await hub.invokeChrome("go_forward", { tabId }));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_reload",
    "Recarrega a aba atual ou informada.",
    {
      tabId: z.number().int().optional(),
      bypassCache: z.boolean().optional().default(false),
    },
    async ({ tabId, bypassCache }) => {
      try {
        return okJson(await hub.invokeChrome("reload", { tabId, bypassCache }));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_read_page",
    "Lê o conteúdo visível e lista todos os elementos interativos da página com referências [ref_1], [ref_2]... para clicar ou digitar com precisão.",
    {
      tabId: z.number().int().optional().describe("ID da aba. Se omitido, usa a aba ativa."),
      maxElements: z.number().int().min(10).max(400).optional().default(180),
      includeText: z.boolean().optional().default(true),
    },
    async ({ tabId, maxElements, includeText }) => {
      try {
        const snap = await hub.invokeChrome<PageSnapshot>("read_page", {
          tabId,
          maxElements,
          includeText,
        });
        return {
          content: [{ type: "text" as const, text: formatSnapshotForAgent(snap) }],
        };
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_click",
    "Clica em um elemento usando ref (ex.: 'ref_4' obtido no chrome_read_page), seletor CSS ou coordenadas (x, y).",
    {
      tabId: z.number().int().optional(),
      ref: z.string().optional().describe("Referência do elemento obtida via chrome_read_page (ex.: ref_12)."),
      selector: z.string().optional().describe("Seletor CSS alternativo."),
      x: z.number().optional().describe("Coordenada X na viewport."),
      y: z.number().optional().describe("Coordenada Y na viewport."),
      doubleClick: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("click", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_type",
    "Foca um campo de texto (por ref ou selector) e digita o texto informado.",
    {
      tabId: z.number().int().optional(),
      ref: z.string().optional().describe("Referência do input/textarea (ex.: ref_3)."),
      selector: z.string().optional().describe("Seletor CSS do input."),
      text: z.string().describe("Texto a digitar."),
      clearFirst: z.boolean().optional().default(false).describe("Limpar conteúdo atual antes de digitar."),
      pressEnter: z.boolean().optional().default(false).describe("Pressionar Enter após digitar."),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("type", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_press_key",
    "Pressiona uma tecla ou atalho (ex.: Enter, Escape, Tab, ArrowDown, Backspace).",
    {
      tabId: z.number().int().optional(),
      key: z.string().describe("Nome da tecla (ex.: Enter, Escape, Tab, ArrowDown)."),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("press_key", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_hover",
    "Move o cursor sobre um elemento (por ref, selector ou x/y) para abrir menus ou tooltips.",
    {
      tabId: z.number().int().optional(),
      ref: z.string().optional(),
      selector: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("hover", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_scroll",
    "Rola a página ou rola até um elemento específico (toRef).",
    {
      tabId: z.number().int().optional(),
      direction: z.enum(["up", "down", "left", "right"]).optional().default("down"),
      amount: z.number().int().min(50).max(5000).optional().default(600),
      toRef: z.string().optional().describe("Referência de elemento para centralizar na tela."),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("scroll", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_select_option",
    "Seleciona uma opção em um elemento <select> por valor ou texto visível.",
    {
      tabId: z.number().int().optional(),
      ref: z.string().optional(),
      selector: z.string().optional(),
      value: z.string().describe("Valor ou label da opção a selecionar."),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("select_option", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_upload_file",
    "Anexa um ou mais arquivos locais do disco (inclusive arquivos grandes de dezenas/centenas de MB) diretamente em um <input type='file'> via CDP DOM.setFileInputFiles, sem trafegar o conteúdo pelo WebSocket.",
    {
      tabId: z.number().int().optional().describe("ID da aba. Se omitido, usa a aba ativa."),
      ref: z.string().optional().describe("Referência do <input type='file'> obtida em chrome_read_page (ex.: ref_3)."),
      selector: z.string().optional().describe("Seletor CSS do <input type='file'> (padrão: input[type='file'])."),
      files: z
        .array(z.string().min(1))
        .min(1)
        .describe("Caminhos absolutos dos arquivos locais no disco para enviar."),
    },
    async ({ tabId, ref, selector, files }) => {
      try {
        const resolvedFiles: string[] = [];
        const fileStats: Array<{ path: string; sizeBytes: number; sizeMB: number }> = [];

        for (const rawPath of files) {
          const absPath = path.resolve(rawPath);
          if (!fs.existsSync(absPath)) {
            throw new Error(`Arquivo não encontrado no disco: ${absPath}`);
          }
          const stat = fs.statSync(absPath);
          if (!stat.isFile()) {
            throw new Error(`O caminho não é um arquivo regular: ${absPath}`);
          }
          resolvedFiles.push(absPath);
          fileStats.push({
            path: absPath,
            sizeBytes: stat.size,
            sizeMB: Number((stat.size / (1024 * 1024)).toFixed(2)),
          });
        }

        const res = await hub.invokeChrome("upload_file", {
          tabId,
          ref,
          selector: selector || (!ref ? "input[type='file']" : undefined),
          files: resolvedFiles,
        });

        return okJson({
          ...(typeof res === "object" && res !== null ? res : { result: res }),
          files: fileStats,
        });
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_wait_for",
    "Aguarda até que um texto apareça na página, um seletor exista, ou um tempo em ms passe.",
    {
      tabId: z.number().int().optional(),
      text: z.string().optional().describe("Texto esperado na página."),
      selector: z.string().optional().describe("Seletor CSS esperado."),
      ms: z.number().int().min(100).max(15000).optional().describe("Tempo fixo de espera em ms."),
      timeoutMs: z.number().int().min(500).max(20000).optional().default(8000),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("wait_for", params, (params.timeoutMs ?? 8000) + 5000));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_screenshot",
    "Captura uma imagem (screenshot) da aba visível no Chrome e retorna a imagem para inspeção visual.",
    {
      tabId: z.number().int().optional(),
      format: z.enum(["jpeg", "png"]).optional().default("jpeg"),
      quality: z.number().int().min(20).max(100).optional().default(75),
    },
    async ({ tabId, format, quality }) => {
      try {
        const res = await hub.invokeChrome<{
          dataBase64: string;
          mimeType: string;
          url: string;
          title: string;
        }>("screenshot", { tabId, format, quality });

        return {
          content: [
            {
              type: "text" as const,
              text: `Screenshot capturado de "${res.title}" (${res.url})`,
            },
            {
              type: "image" as const,
              data: res.dataBase64,
              mimeType: res.mimeType,
            },
          ],
        };
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_get_console_logs",
    "Retorna logs e erros recentes do console da aba (capturados via Chrome Debugger).",
    {
      tabId: z.number().int().optional(),
      limit: z.number().int().min(1).max(200).optional().default(50),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("get_console_logs", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_get_network_requests",
    "Retorna requisições de rede recentes (e erros HTTP) capturadas na aba.",
    {
      tabId: z.number().int().optional(),
      failedOnly: z.boolean().optional().default(false),
      limit: z.number().int().min(1).max(200).optional().default(50),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("get_network_requests", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_evaluate_js",
    "Executa uma expressão JavaScript no contexto da página (requer permissão allowJsEval ativada).",
    {
      tabId: z.number().int().optional(),
      expression: z.string().describe("Expressão ou IIFE JavaScript a executar."),
    },
    async (params) => {
      try {
        return okJson(await hub.invokeChrome("evaluate_js", params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_list_media",
    "Lista vídeos e streams capturados na aba via Networking (webRequest: .mp4, .webm, .mov, .m3u8 HLS, .mpd) e elementos <video> do DOM, sinalizando se há proteção DRM (EME).",
    {
      tabId: z.number().int().optional().describe("ID da aba. Se omitido, usa a aba ativa."),
    },
    async ({ tabId }) => {
      try {
        return okJson(await hub.invokeChrome("list_media", { tabId }));
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "chrome_download_media",
    "Baixa um vídeo direto (.mp4/.webm/.mov via chrome.downloads respeitando HTTPS/HSTS), une vídeo + áudio separados (passando audioUrl via ffmpeg sem perda), ou baixa stream HLS (.m3u8) não criptografado (via ffmpeg para ~/Downloads/antigravity-media). Streams protegidos por DRM ou criptografia são recusados.",
    {
      url: z.string().url().describe("URL do vídeo ou manifesto .m3u8 obtido em chrome_list_media."),
      audioUrl: z.string().url().optional().describe("URL da faixa de áudio separada (ex.: Instagram/Facebook DASH) para unir ao vídeo via ffmpeg."),
      kind: z.enum(["direct", "hls", "dash"]).optional().describe("Tipo de mídia (detectado automaticamente se omitido)."),
      filename: z.string().optional().describe("Nome de arquivo desejado (sem precisar de extensão)."),
      referer: z.string().optional().describe("URL da página de origem (Referer)."),
      outputDir: z.string().optional().describe("Pasta destino local (apenas para HLS/mux ffmpeg; padrão: ~/Downloads/antigravity-media)."),
    },
    async (params) => {
      try {
        return okJson(await media.download(params));
      } catch (err) {
        return errText(err);
      }
    },
  );

  return server;
}
