#!/usr/bin/env node
// Gera os ícones provisórios do site e do PWA (US6) em apps/web/public/icons/, sem dependências:
// PNG desenhado à mão (zlib do Node) e um SVG equivalente. Símbolo: uma "página" com um ponto e
// três linhas (notícias/conteúdo), branco sobre o azul do painel. Substituível pelo logo oficial.
//
//   node scripts/gen-icons.mjs

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "web", "public", "icons");
const BLUE = [0x1e, 0x3a, 0x8a];
const WHITE = [0xff, 0xff, 0xff];

/** Formas em coordenadas de 0 a 1. `safe` encolhe o símbolo (zona segura do ícone maskable). */
function shapes(safe) {
  const s = safe ? 0.8 : 1; // fator do símbolo
  const c = (v) => 0.5 + (v - 0.5) * s;
  return {
    dot: { cx: c(0.3), cy: c(0.3), r: 0.075 * s },
    bars: [
      { x: c(0.43), y: c(0.255), w: 0.33 * s, h: 0.09 * s },
      { x: c(0.24), y: c(0.47), w: 0.52 * s, h: 0.09 * s },
      { x: c(0.24), y: c(0.65), w: 0.38 * s, h: 0.09 * s },
    ],
  };
}

function inRoundRect(x, y, r) {
  // quadrado de 0..1 com cantos de raio r
  const dx = Math.max(r - x, 0, x - (1 - r));
  const dy = Math.max(r - y, 0, y - (1 - r));
  return dx * dx + dy * dy <= r * r;
}

function inBar(x, y, b) {
  const r = b.h / 2;
  if (x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h) return false;
  const cx = Math.min(Math.max(x, b.x + r), b.x + b.w - r);
  const dx = x - cx;
  const dy = y - (b.y + r);
  return dx * dx + dy * dy <= r * r;
}

/** RGBA de um pixel, com supersampling 4×4 para bordas suaves. */
function render(size, { maskable }) {
  const sh = shapes(maskable);
  const px = Buffer.alloc(size * size * 4);
  const N = 4;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let bg = 0;
      let fg = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const x = (i + (sx + 0.5) / N) / size;
          const y = (j + (sy + 0.5) / N) / size;
          const inside = maskable ? true : inRoundRect(x, y, 0.18);
          if (!inside) continue;
          bg += 1;
          const d = (x - sh.dot.cx) ** 2 + (y - sh.dot.cy) ** 2 <= sh.dot.r ** 2;
          if (d || sh.bars.some((b) => inBar(x, y, b))) fg += 1;
        }
      }
      const total = N * N;
      const a = bg / total;
      const f = bg ? fg / bg : 0;
      const o = (j * size + i) * 4;
      for (let k = 0; k < 3; k++) px[o + k] = Math.round(BLUE[k] * (1 - f) + WHITE[k] * f);
      px[o + 3] = Math.round(a * 255);
    }
  }
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // sem filtro
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function svg() {
  const sh = shapes(false);
  const k = (v) => +(v * 512).toFixed(1);
  const bars = sh.bars
    .map((b) => `<rect x="${k(b.x)}" y="${k(b.y)}" width="${k(b.w)}" height="${k(b.h)}" rx="${k(b.h / 2)}"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Intranet"><title>Intranet</title><rect width="512" height="512" rx="92" fill="#1e3a8a"/><g fill="#fff"><circle cx="${k(sh.dot.cx)}" cy="${k(sh.dot.cy)}" r="${k(sh.dot.r)}"/>${bars}</g></svg>\n`;
}

mkdirSync(out, { recursive: true });
for (const [name, size, maskable] of [
  ["icon-192.png", 192, false],
  ["icon-512.png", 512, false],
  ["icon-maskable-512.png", 512, true],
  ["apple-touch-icon.png", 180, true],
  ["favicon-32.png", 32, false],
]) {
  writeFileSync(join(out, name), png(size, render(size, { maskable })));
}
writeFileSync(join(out, "icon.svg"), svg());
console.log(`Ícones gerados em ${out}`);
