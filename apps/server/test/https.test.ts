import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Config } from "../src/core/config/index.ts";
import { TlsError } from "../src/core/http/server.ts";
import { silentLogger } from "../src/core/log/index.ts";
import { type RunningApp, startApp } from "../src/main.ts";
import { testConfig } from "./helpers/app.ts";
import { freePort, TLS_FIXTURES } from "./helpers/setup.ts";

// T042: boot HTTPS com PFX e PEM, recusa de certificado inválido, redirecionamento HTTP→HTTPS.

const fixture = (name: string) => join(TLS_FIXTURES, name);
const CA = readFileSync(fixture("server.crt"));

const apps: RunningApp[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.stop();
  for (const d of dirs.splice(0)) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch (err) {
      // diagnóstico do EPERM só visto no Windows do CI: o que ainda está na pasta
      const left = readdirSync(d, { recursive: true });
      throw new Error(`não foi possível apagar ${d}; restou: ${JSON.stringify(left)}`, { cause: err });
    }
  }
});

function httpsConfig(tls: Config["tls"], extra: Partial<Config> = {}): Config {
  const dataDir = mkdtempSync(join(tmpdir(), "nexhub-https-"));
  dirs.push(dataDir);
  return testConfig({ dataDir, transport: "https", tls, publicOrigin: "https://localhost", ...extra });
}

async function start(config: Config) {
  const app = await startApp({ config, logger: silentLogger });
  apps.push(app);
  return app;
}

function get(port: number): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      { host: "127.0.0.1", port, path: "/api/v1/health", servername: "localhost", ca: CA },
      (res) => {
        let body = "";
        res.on("data", (c) => {
          body += c;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("HTTPS nativo", () => {
  it("sobe com PEM e responde com certificado verificável", async () => {
    const app = await start(httpsConfig({ cert: fixture("server.crt"), key: fixture("server.key") }));
    const res = await get(app.server.port);
    expect(res.status).toBe(200);
    expect(res.headers["strict-transport-security"]).toBeDefined();
  });

  it("sobe com PFX e senha", async () => {
    const app = await start(httpsConfig({ pfx: fixture("server.pfx"), passphrase: "teste-pfx" }));
    expect((await get(app.server.port)).status).toBe(200);
  });

  it.each([
    ["PFX com senha errada", { pfx: fixture("server.pfx"), passphrase: "errada" }, /inválidos|senha/i],
    ["certificado vencido", { cert: fixture("expired.crt"), key: fixture("expired.key") }, /expirou/],
    [
      "chave que não corresponde",
      { cert: fixture("server.crt"), key: fixture("other.key") },
      /corresponde|inválidos/,
    ],
    [
      "arquivo inexistente",
      { cert: fixture("nao-existe.crt"), key: fixture("server.key") },
      /Não foi possível ler/,
    ],
  ] as const)("recusa %s com motivo legível", async (_name, tls, message) => {
    const promise = start(httpsConfig({ ...tls }));
    await expect(promise).rejects.toBeInstanceOf(TlsError);
    await expect(promise).rejects.toThrow(message);
  });

  it("redireciona HTTP para a origem pública em HTTPS (308, preserva caminho)", async () => {
    const redirectPort = await freePort();
    await start(
      httpsConfig(
        { cert: fixture("server.crt"), key: fixture("server.key") },
        { httpRedirectPort: redirectPort, publicOrigin: "https://intranet.test" },
      ),
    );
    const res = await new Promise<{ status: number; location: string | undefined }>((resolve, reject) => {
      const req = httpRequest({ host: "127.0.0.1", port: redirectPort, path: "/noticias?p=2" }, (r) => {
        r.resume();
        resolve({ status: r.statusCode ?? 0, location: r.headers.location });
      });
      req.on("error", reject);
      req.end();
    });
    expect(res.status).toBe(308);
    expect(res.location).toBe("https://intranet.test/noticias?p=2");
  });
});
