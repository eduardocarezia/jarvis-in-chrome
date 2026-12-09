import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import * as esbuild from "esbuild";

const rootDir = path.dirname(new URL(import.meta.url).pathname);
const distDir = path.join(rootDir, "dist");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(path.join(distDir, "sidepanel"), { recursive: true });
fs.mkdirSync(path.join(distDir, "icons"), { recursive: true });

// Minimal pure-Node PNG generator for crisp vector-like rasterized Antigravity icons
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generateIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.44;
  const cornerR = size * 0.24;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = Math.abs(x + 0.5 - cx);
      const dy = Math.abs(y + 0.5 - cy);
      const half = size / 2 - 0.5;
      const inner = half - cornerR;

      let inside = true;
      if (dx > inner && dy > inner) {
        const dist = Math.hypot(dx - inner, dy - inner);
        inside = dist <= cornerR;
      }

      if (!inside) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Dark slate gradient background
      const t = (x + y) / (2 * size);
      let r = Math.round(11 + t * 18);
      let g = Math.round(15 + t * 24);
      let b = Math.round(28 + t * 38);

      // Orbit ring + 4-point Antigravity spark in cyan -> indigo
      const distCenter = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const ringDiff = Math.abs(distCenter - radius * 0.72);
      const sparkVal = Math.pow(dx / (radius * 0.65), 0.55) + Math.pow(dy / (radius * 0.65), 0.55);

      if (sparkVal < 0.85 || ringDiff < Math.max(1.1, size * 0.055)) {
        r = Math.round(56 + t * 73);
        g = Math.round(189 - t * 49);
        b = Math.round(248);
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(distDir, "icons", `icon-${size}.png`), generateIconPng(size));
}

await esbuild.build({
  entryPoints: {
    background: path.join(rootDir, "src/background/service-worker.ts"),
    "sidepanel/app": path.join(rootDir, "src/sidepanel/app.ts"),
  },
  outdir: distDir,
  bundle: true,
  format: "esm",
  target: ["chrome120"],
  sourcemap: true,
});

await esbuild.build({
  entryPoints: {
    content: path.join(rootDir, "src/content/agent-overlay.ts"),
  },
  outdir: distDir,
  bundle: true,
  format: "iife",
  target: ["chrome120"],
  sourcemap: true,
});

fs.copyFileSync(path.join(rootDir, "manifest.json"), path.join(distDir, "manifest.json"));
fs.copyFileSync(
  path.join(rootDir, "src/sidepanel/index.html"),
  path.join(distDir, "sidepanel/index.html"),
);
fs.copyFileSync(
  path.join(rootDir, "src/sidepanel/styles.css"),
  path.join(distDir, "sidepanel/styles.css"),
);

console.log("✓ Extensão compilada em packages/extension/dist");
