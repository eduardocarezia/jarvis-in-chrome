import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { WebSocket } from "ws";
import { PermissionService } from "../src/services/permission.service.js";
import { ChromeHubService } from "../src/services/chrome-hub.service.js";
import { AgyChatService } from "../src/services/agy-chat.service.js";
import {
  MediaDownloadService,
  inspectManifestForProtection,
} from "../src/services/media-download.service.js";
import { createBridgeServer } from "../src/server/http-server.js";

test("PermissionService enforces denylist, allowlist, chrome:// block, js eval, and pause", () => {
  const tmpFile = path.join(os.tmpdir(), `agy-perm-test-${Date.now()}.json`);
  try {
    const perms = new PermissionService(tmpFile);

    // chrome:// is always blocked
    assert.equal(perms.checkAction("navigate", "chrome://settings").allowed, false);

    // allow_all permits regular https by default
    assert.equal(perms.checkAction("navigate", "https://example.com").allowed, true);

    // denylist blocks matching host and subdomains
    perms.updateConfig({ denylist: ["bank.com"] });
    assert.equal(perms.checkAction("navigate", "https://app.bank.com/login").allowed, false);
    assert.equal(perms.checkAction("navigate", "https://safe.com").allowed, true);

    // allowlist_only blocks non-matching hosts
    perms.updateConfig({ mode: "allowlist_only", allowlist: ["localhost:3000", "*.glow.ai"] });
    assert.equal(perms.checkAction("navigate", "http://localhost:3000/home").allowed, true);
    assert.equal(perms.checkAction("navigate", "http://localhost:8080/home").allowed, false);
    assert.equal(perms.checkAction("navigate", "https://app.glow.ai/dash").allowed, true);
    assert.equal(perms.checkAction("navigate", "https://other.io").allowed, false);

    // allowJsEval toggle
    perms.updateConfig({ mode: "allow_all", allowJsEval: false });
    assert.equal(perms.checkAction("evaluate_js", "https://example.com").allowed, false);

    // paused blocks actions except metadata
    perms.setPaused(true);
    assert.equal(perms.checkAction("click", "https://example.com").allowed, false);
    assert.equal(perms.checkAction("list_tabs").allowed, true);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test("Bridge HTTP + Extension WebSocket + Streamable HTTP MCP round-trip", async () => {
  const tmpFile = path.join(os.tmpdir(), `agy-bridge-test-${Date.now()}.json`);
  const port = 48000 + Math.floor(Math.random() * 1000);
  const host = "127.0.0.1";
  const baseUrl = `http://${host}:${port}`;

  const permissions = new PermissionService(tmpFile);
  const hub = new ChromeHubService(permissions, `${baseUrl}/mcp`);
  const chat = new AgyChatService(hub);
  const bridge = createBridgeServer({ host, port, hub, permissions, chat });

  await bridge.start();

  let extWs: WebSocket | null = null;
  try {
    // 1. Connect simulated Chrome Extension
    extWs = new WebSocket(`ws://${host}:${port}/ws/extension`);
    await new Promise<void>((resolve, reject) => {
      extWs!.once("open", () => resolve());
      extWs!.once("error", reject);
    });

    const mockTabs = [
      { id: 101, windowId: 1, title: "Painel Glow", url: "https://app.glow.ai", active: true },
    ];

    extWs.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as { type: string; id?: string; action?: string };
      if (msg.type === "rpc_request" && msg.id) {
        if (msg.action === "list_tabs") {
          extWs!.send(JSON.stringify({ type: "rpc_response", id: msg.id, ok: true, result: mockTabs }));
        } else if (msg.action === "read_page") {
          extWs!.send(
            JSON.stringify({
              type: "rpc_response",
              id: msg.id,
              ok: true,
              result: {
                tabId: 101,
                url: "https://app.glow.ai",
                title: "Painel Glow",
                viewport: { width: 1440, height: 900, scrollX: 0, scrollY: 0, scrollHeight: 1200 },
                text: "Bem-vindo ao Painel Glow",
                elements: [
                  {
                    ref: "ref_1",
                    tag: "button",
                    text: "Exportar CSV",
                    rect: { x: 200, y: 100, width: 120, height: 36 },
                  },
                ],
              },
            }),
          );
        } else {
          extWs!.send(JSON.stringify({ type: "rpc_response", id: msg.id, ok: true, result: { ok: true } }));
        }
      }
    });

    extWs.send(
      JSON.stringify({
        type: "extension_hello",
        version: "1.0.0",
        tabs: mockTabs,
        paused: false,
      }),
    );

    // Wait briefly for hello handshake
    await new Promise((r) => setTimeout(r, 80));

    // 2. Check /health
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { extensionConnected: boolean; tabCount: number };
    assert.equal(health.extensionConnected, true);
    assert.equal(health.tabCount, 1);

    // 3. Call MCP tools/list over Streamable HTTP
    const mcpListRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    });
    assert.equal(mcpListRes.status, 200);
    const listText = await mcpListRes.text();
    assert.ok(listText.includes("chrome_read_page"), "MCP tools/list should expose chrome_read_page");
    assert.ok(listText.includes("chrome_screenshot"), "MCP tools/list should expose chrome_screenshot");

    // 4. Call MCP chrome_read_page -> goes through WS to mock extension and returns formatted snapshot
    const readRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "chrome_read_page", arguments: {} },
      }),
    });
    assert.equal(readRes.status, 200);
    const readText = await readRes.text();
    assert.ok(readText.includes("ref_1"), "Snapshot should contain element ref_1");
    assert.ok(readText.includes("Exportar CSV"), "Snapshot should contain button text");

    // 5. Test chrome_upload_file with a real temporary file on disk
    const bigTmpFile = path.join(os.tmpdir(), `agy-upload-test-${Date.now()}.bin`);
    fs.writeFileSync(bigTmpFile, Buffer.alloc(2 * 1024 * 1024, 0x42)); // 2 MB real file
    try {
      const uploadRes = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "chrome_upload_file",
            arguments: { ref: "ref_3", files: [bigTmpFile] },
          },
        }),
      });
      assert.equal(uploadRes.status, 200);
      const uploadText = await uploadRes.text();
      assert.ok(uploadText.includes("2097152"), "Upload result should report exact file byte size");
    } finally {
      fs.rmSync(bigTmpFile, { force: true });
    }

    // 6. Pause via REST API and verify MCP chrome_read_page is blocked
    const pauseRes = await fetch(`${baseUrl}/api/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(pauseRes.status, 200);

    const blockedRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "chrome_read_page", arguments: {} },
      }),
    });
    const blockedText = await blockedRes.text();
    assert.ok(blockedText.includes("pausado"), "Paused agent should return clear pause message");
  } finally {
    extWs?.close();
    await bridge.stop();
    fs.rmSync(tmpFile, { force: true });
  }
});

test("MediaDownloadService detects DRM/encryption and downloads unencrypted HLS via ffmpeg", async () => {
  // Unit checks for DRM / encryption detection
  assert.equal(
    inspectManifestForProtection("#EXTM3U\n#EXT-X-TARGETDURATION:4\nseg0.ts\n#EXT-X-ENDLIST").protected,
    false,
  );
  assert.equal(
    inspectManifestForProtection("#EXTM3U\n#EXT-X-KEY:METHOD=NONE\nseg0.ts").protected,
    false,
  );
  assert.equal(
    inspectManifestForProtection('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://x/k"\nseg0.ts').protected,
    true,
  );
  assert.equal(
    inspectManifestForProtection("<MPD><ContentProtection schemeIdUri='urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed'/></MPD>").protected,
    true,
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-hls-test-"));
  const outDir = path.join(tmpDir, "out");
  const permissions = new PermissionService(path.join(tmpDir, "perm.json"));
  const hub = new ChromeHubService(permissions, "http://127.0.0.1:47821/mcp");
  const media = new MediaDownloadService(hub);

  let server: http.Server | null = null;
  try {
    // Reject DRM flag immediately
    await assert.rejects(
      () => media.download({ url: "https://example.com/v.mp4", drmProtected: true }),
      /DRM/i,
    );

    if (!media.hasFfmpeg()) return;

    // Generate a tiny real unencrypted HLS stream (2s testsrc)
    const m3u8Path = path.join(tmpDir, "stream.m3u8");
    execFileSync(
      "/opt/homebrew/bin/ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=2:size=320x180:rate=15",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "hls",
        "-hls_time",
        "1",
        "-hls_list_size",
        "0",
        m3u8Path,
      ],
    );

    const encPath = path.join(tmpDir, "encrypted.m3u8");
    fs.writeFileSync(
      encPath,
      '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay"\n#EXTINF:1.0,\nseg0.ts\n#EXT-X-ENDLIST\n',
    );

    const hlsPort = 49100 + Math.floor(Math.random() * 500);
    server = http.createServer((req, res) => {
      const reqPath = path.basename((req.url || "/").split("?")[0]);
      const full = path.join(tmpDir, reqPath);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        res.writeHead(200, {
          "Content-Type": reqPath.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t",
        });
        fs.createReadStream(full).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server!.listen(hlsPort, "127.0.0.1", () => resolve()));

    // Encrypted HLS must be rejected
    await assert.rejects(
      () => media.download({ url: `http://127.0.0.1:${hlsPort}/encrypted.m3u8`, kind: "hls", outputDir: outDir }),
      /DRM|criptografado/i,
    );

    // Unencrypted HLS must download and remux cleanly to .mp4
    const result = await media.download({
      url: `http://127.0.0.1:${hlsPort}/stream.m3u8`,
      kind: "hls",
      filename: "meu-teste-hls",
      outputDir: outDir,
    });
    assert.equal(result.ok, true);
    assert.equal(result.method, "ffmpeg_hls_remux");
    assert.ok(typeof result.outputPath === "string" && fs.existsSync(result.outputPath));
    assert.ok(Number(result.sizeBytes) > 1000, "Remuxed MP4 should be non-empty");
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ChromeHubService scopes overlay strictly to controlled MCP tabs and never leaks before screenshot or on passive calls", async () => {
  const tmpFile = path.join(os.tmpdir(), `agy-overlay-scope-test-${Date.now()}.json`);
  const port = 49600 + Math.floor(Math.random() * 300);
  const host = "127.0.0.1";
  const baseUrl = `http://${host}:${port}`;

  const permissions = new PermissionService(tmpFile);
  const hub = new ChromeHubService(permissions, `${baseUrl}/mcp`);
  const chat = new AgyChatService(hub);
  const bridge = createBridgeServer({ host, port, hub, permissions, chat });

  await bridge.start();

  let extWs: WebSocket | null = null;
  const receivedRpc: Array<{ action: string; params: Record<string, unknown> }> = [];
  let sawOverlayBeforeScreenshot = false;

  try {
    extWs = new WebSocket(`ws://${host}:${port}/ws/extension`);
    await new Promise<void>((resolve, reject) => {
      extWs!.once("open", () => resolve());
      extWs!.once("error", reject);
    });

    const userTab = {
      id: 101,
      windowId: 1,
      title: "Aba Pessoal do Usuário",
      url: "https://user.example.com",
      active: true,
    };
    const agentTab = {
      id: 202,
      windowId: 1,
      title: "Nova Aba do Agente",
      url: "https://agent.example.com",
      active: false,
    };

    extWs.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        id?: string;
        action?: string;
        params?: Record<string, unknown>;
      };
      if (msg.type !== "rpc_request" || !msg.id || !msg.action) return;

      receivedRpc.push({ action: msg.action, params: msg.params ?? {} });

      if (msg.action === "set_agent_active") {
        extWs!.send(JSON.stringify({ type: "rpc_response", id: msg.id, ok: true, result: { ok: true } }));
        return;
      }

      if (msg.action === "list_tabs") {
        extWs!.send(JSON.stringify({ type: "rpc_response", id: msg.id, ok: true, result: [userTab] }));
      } else if (msg.action === "get_active_tab") {
        extWs!.send(JSON.stringify({ type: "rpc_response", id: msg.id, ok: true, result: userTab }));
      } else if (msg.action === "list_media") {
        extWs!.send(
          JSON.stringify({
            type: "rpc_response",
            id: msg.id,
            ok: true,
            result: { items: [], drmDetectedOnPage: false },
          }),
        );
      } else if (msg.action === "new_tab") {
        setTimeout(() => {
          extWs!.send(JSON.stringify({ type: "rpc_response", id: msg.id, ok: true, result: agentTab }));
        }, 25);
      } else if (msg.action === "close_tab") {
        extWs!.send(
          JSON.stringify({
            type: "rpc_response",
            id: msg.id,
            ok: true,
            result: { closed: true, tabId: msg.params?.tabId },
          }),
        );
      } else if (msg.action === "screenshot") {
        sawOverlayBeforeScreenshot = receivedRpc.some((r) => r.action === "set_agent_active");
        setTimeout(() => {
          extWs!.send(
            JSON.stringify({
              type: "rpc_response",
              id: msg.id,
              ok: true,
              result: {
                tabId: msg.params?.tabId ?? userTab.id,
                dataBase64: "ZmFrZQ==",
                mimeType: "image/jpeg",
                url: userTab.url,
                title: userTab.title,
              },
            }),
          );
        }, 20);
      } else {
        extWs!.send(JSON.stringify({ type: "rpc_response", id: msg.id, ok: true, result: { ok: true } }));
      }
    });

    extWs.send(
      JSON.stringify({
        type: "extension_hello",
        version: "1.0.0",
        tabs: [userTab],
        paused: false,
      }),
    );
    await new Promise((r) => setTimeout(r, 60));

    // 1. Passive Side Panel HTTP endpoints + silent/non-interactive actions must NEVER send set_agent_active
    const tabsRes = await fetch(`${baseUrl}/api/tabs`);
    assert.equal(tabsRes.status, 200);
    const mediaRes = await fetch(`${baseUrl}/api/media`);
    assert.equal(mediaRes.status, 200);

    await hub.invokeChrome("list_tabs");
    await hub.invokeChrome("get_active_tab");
    await hub.invokeChrome("list_media", {});
    await hub.invokeChrome("switch_tab", { tabId: userTab.id });
    await hub.invokeChrome("download_media", { url: "https://cdn.example.com/v.mp4" });
    await hub.invokeChrome("read_page", { tabId: userTab.id }, { silent: true });

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(
      receivedRpc.filter((r) => r.action === "set_agent_active").length,
      0,
      "Passive/silent/non-interactive calls must never trigger set_agent_active",
    );
    assert.equal(hub.getActiveAgentTab(), null);
    assert.equal(hub.hasActiveOverlayTimer(userTab.id), false);

    // 2. new_tab must NOT pulse the user's already-active tab (101); ONLY pulse the newly created tab (202) AFTER resolution
    receivedRpc.length = 0;
    await hub.invokeChrome("new_tab", { url: agentTab.url, active: false });
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(receivedRpc[0]?.action, "new_tab", "new_tab RPC must be sent before any overlay pulse");
    const newTabOverlays = receivedRpc.filter((r) => r.action === "set_agent_active");
    assert.equal(newTabOverlays.length, 1, "new_tab should emit exactly one set_agent_active after creation");
    assert.equal(newTabOverlays[0]?.params.tabId, agentTab.id, "overlay must target newly created tab 202");
    assert.equal(newTabOverlays[0]?.params.active, true);
    assert.equal(
      newTabOverlays.some((r) => r.params.tabId === userTab.id),
      false,
      "new_tab must never activate overlay on user's active tab 101",
    );
    assert.equal(hub.getActiveAgentTab()?.tabId, agentTab.id);
    assert.equal(hub.hasActiveOverlayTimer(agentTab.id), true);
    assert.equal(hub.hasActiveOverlayTimer(userTab.id), false);

    // 3. close_tab clears active overlay state & timer without sending set_agent_active
    receivedRpc.length = 0;
    await hub.invokeChrome("close_tab", { tabId: agentTab.id });
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(
      receivedRpc.filter((r) => r.action === "set_agent_active").length,
      0,
      "close_tab must not pulse overlay",
    );
    assert.equal(hub.getActiveAgentTab(), null, "close_tab must clear activeAgentTab");
    assert.equal(hub.hasActiveOverlayTimer(agentTab.id), false, "close_tab must clear overlay timer");

    // 4. screenshot must NOT trigger set_agent_active BEFORE capture; only cleanly AFTER capture finishes
    receivedRpc.length = 0;
    sawOverlayBeforeScreenshot = false;
    await hub.invokeChrome("screenshot", { tabId: userTab.id, format: "jpeg", quality: 75 });
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(sawOverlayBeforeScreenshot, false, "set_agent_active must NOT be sent before screenshot capture");
    assert.equal(receivedRpc[0]?.action, "screenshot", "screenshot RPC must arrive before any set_agent_active");
    const postShotOverlays = receivedRpc.filter((r) => r.action === "set_agent_active");
    assert.equal(postShotOverlays.length, 1, "screenshot should pulse overlay once after capture completes");
    assert.equal(postShotOverlays[0]?.params.tabId, userTab.id);
    assert.equal(postShotOverlays[0]?.params.active, true);

    // 5. Real page-interaction action (click) pulses overlay BEFORE sending click
    receivedRpc.length = 0;
    await hub.invokeChrome("click", { tabId: agentTab.id, ref: "ref_1" });
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(receivedRpc[0]?.action, "set_agent_active");
    assert.equal(receivedRpc[0]?.params.tabId, agentTab.id);
    assert.equal(receivedRpc[1]?.action, "click");
  } finally {
    extWs?.close();
    await bridge.stop();
    fs.rmSync(tmpFile, { force: true });
  }
});
