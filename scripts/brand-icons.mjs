#!/usr/bin/env node
// Gera os ícones do site e do PWA em apps/web/public/icons/ a partir do pacote de marca
// (design/marca/02-icones). Os SVGs são copiados como estão; os PNGs são renderizados pelo
// Chromium do Playwright (dependência de desenvolvimento já usada nos testes E2E), então o
// resultado é fiel aos gradientes e máscaras do original. Rode de novo se a marca mudar:
//
//   node scripts/brand-icons.mjs
//
// Os arquivos gerados vão para o repositório: o build e o pacote não dependem do Playwright.

import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const brand = join(root, "design", "marca", "02-icones");
const out = join(root, "apps", "web", "public", "icons");
mkdirSync(out, { recursive: true });

const appIcon = readFileSync(join(brand, "app", "nexhub-app-icone.svg"), "utf8");
const smallIcon = readFileSync(join(brand, "app", "nexhub-app-icone-pequeno.svg"), "utf8");
const touchIcon = readFileSync(join(brand, "web", "apple-touch-icon.svg"), "utf8");
// maskable: o sistema recorta o formato; o fundo precisa ir até a borda (sem cantos
// arredondados). O símbolo já cabe na zona segura (80% central).
const maskable = appIcon.replaceAll(/\srx="[^"]*"/g, "");
if (maskable === appIcon) throw new Error("ícone do app mudou: ajuste o recorte do maskable");

// SVGs servidos diretamente
copyFileSync(join(brand, "web", "favicon.svg"), join(out, "favicon.svg"));
copyFileSync(join(brand, "app", "nexhub-app-icone.svg"), join(out, "icon.svg"));

const pngs = [
  { file: "favicon-32.png", svg: smallIcon, size: 32 },
  { file: "apple-touch-icon.png", svg: touchIcon, size: 180 },
  { file: "icon-192.png", svg: appIcon, size: 192 },
  { file: "icon-512.png", svg: appIcon, size: 512 },
  { file: "icon-maskable-512.png", svg: maskable, size: 512 },
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const { file, svg, size } of pngs) {
    await page.setViewportSize({ width: size, height: size });
    const sized = svg.replace(/<svg\b/, `<svg style="display:block;width:${size}px;height:${size}px"`);
    await page.setContent(`<!doctype html><body style="margin:0;background:transparent">${sized}</body>`);
    await page
      .locator("svg")
      .first()
      .screenshot({ path: join(out, file), omitBackground: true });
    console.log(`  ${file} (${size}×${size})`);
  }
} finally {
  await browser.close();
}
console.log("Ícones gerados em apps/web/public/icons/");
