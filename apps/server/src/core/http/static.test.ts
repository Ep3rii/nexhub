import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { buildApp } from "./app.ts";
import { CSP_NONCE_PLACEHOLDER, mountStatic } from "./static.ts";

const dir = mkdtempSync(join(tmpdir(), "nexhub-static-"));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

mkdirSync(join(dir, "assets"));
writeFileSync(
  join(dir, "index.html"),
  `<!doctype html><html><head><meta property="csp-nonce" nonce="${CSP_NONCE_PLACEHOLDER}">` +
    `<script type="module" nonce="${CSP_NONCE_PLACEHOLDER}" src="/assets/index-AbCdEf12.js"></script></head></html>`,
);
writeFileSync(join(dir, "assets", "index-AbCdEf12.js"), "console.log(1)");

async function app() {
  const t = await createTestApp();
  return buildApp(t.core, { mountStatic: (a) => mountStatic(a, dir) });
}

function nonceFromCsp(res: Response): string {
  const csp = res.headers.get("content-security-policy") ?? "";
  const m = /style-src 'self' 'nonce-([^']+)'/.exec(csp);
  if (!m?.[1]) throw new Error(`CSP sem nonce: ${csp}`);
  return m[1];
}

describe("index.html com nonce da CSP", () => {
  it("injeta no HTML o mesmo nonce do cabeçalho e não deixa o marcador", async () => {
    const a = await app();
    const res = await a.request("http://x/");
    const html = await res.text();
    const nonce = nonceFromCsp(res);
    expect(nonce.length).toBeGreaterThanOrEqual(16);
    expect(html).not.toContain(CSP_NONCE_PLACEHOLDER);
    expect(html.match(new RegExp(`nonce="${nonce.replace(/[+/=]/g, "\\$&")}"`, "g"))).toHaveLength(2);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).not.toContain("unsafe-inline");
  });

  it("cada resposta tem um nonce diferente, também em /index.html", async () => {
    const a = await app();
    const n1 = nonceFromCsp(await a.request("http://x/"));
    const r2 = await a.request("http://x/index.html");
    const n2 = nonceFromCsp(r2);
    expect(n1).not.toBe(n2);
    expect(await r2.text()).toContain(`nonce="${n2}"`);
  });

  it("arquivos com hash ficam em cache longo", async () => {
    const a = await app();
    const res = await a.request("http://x/assets/index-AbCdEf12.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
  });
});

describe("cache dos demais arquivos", () => {
  it("arquivo sem hash usa no-cache; inexistente é 404 sem cache longo", async () => {
    writeFileSync(join(dir, "robots.txt"), "User-agent: *");
    const a = await app();
    const ok = await a.request("http://x/robots.txt");
    expect(ok.headers.get("cache-control")).toBe("no-cache");
    const missing = await a.request("http://x/assets/nada-AbCdEf12.js");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control") ?? "").not.toContain("immutable");
  });
});
