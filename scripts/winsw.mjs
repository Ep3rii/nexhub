// WinSW v2.14.2 (MIT): binários autocontidos baixados no empacotamento, conferidos por SHA-256
// (research R7). Não ficam no repositório.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const WINSW_VERSION = "2.14.2";
export const WINSW_FILES = {
  "WinSW-x64.exe": "77bc980a0ad882ada588d7682ad4281fcdf4a540e6dd599e35d3a28d1f622448",
  "WinSW-arm64.exe": "064557d9dc462d74b4e95cda12e0ceceb4be88a8d964723137b703433302a903",
};

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** Garante os binários em `dir`, baixando se faltarem; falha se algum hash divergir. */
export async function ensureWinsw(dir) {
  for (const [name, expected] of Object.entries(WINSW_FILES)) {
    const target = join(dir, name);
    if (existsSync(target) && sha256(readFileSync(target)) === expected) continue;
    const url = `https://github.com/winsw/winsw/releases/download/v${WINSW_VERSION}/${name}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Falha ao baixar ${url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const actual = sha256(buf);
    if (actual !== expected)
      throw new Error(`Hash de ${name} divergente: esperado ${expected}, obtido ${actual}`);
    writeFileSync(target, buf);
  }
}
