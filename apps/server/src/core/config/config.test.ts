import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "./index.ts";

const SECRET = "a".repeat(43);
const base = {
  MI_TRANSPORT: "http",
  MI_PUBLIC_ORIGIN: "http://localhost:8020",
  MI_SESSION_SECRET: SECRET,
  MI_BACKUP_SIGNING_SEED: "b".repeat(43),
};

function problems(env: Record<string, string>): string[] {
  try {
    parseConfig(env, "/inst");
    return [];
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return (e as ConfigError).problems;
  }
}

describe("config", () => {
  it("aplica padrões e resolve caminhos relativos", () => {
    const c = parseConfig(base, "/inst");
    expect(c.port).toBe(8020);
    expect(c.host).toBe("0.0.0.0");
    expect(c.dataDir).toBe(resolve("/inst", "data"));
    expect(c.secure).toBe(false);
    expect(c.uploadMaxBytes).toBe(10 * 1024 ** 3);
  });

  it("exige origem pública em todos os modos", () => {
    const { MI_PUBLIC_ORIGIN: _, ...rest } = base;
    expect(problems(rest).join()).toMatch(/MI_PUBLIC_ORIGIN/);
    expect(problems({ ...base, MI_PUBLIC_ORIGIN: "http://x/painel" }).join()).toMatch(/origem/);
  });

  it("recusa segredos fracos e transporte desconhecido", () => {
    expect(problems({ ...base, MI_SESSION_SECRET: "curto" }).join()).toMatch(/MI_SESSION_SECRET/);
    expect(problems({ ...base, MI_TRANSPORT: "ftp" }).join()).toMatch(/MI_TRANSPORT/);
  });

  it("https exige certificado PFX ou par PEM", () => {
    expect(problems({ ...base, MI_TRANSPORT: "https" }).join()).toMatch(/MI_TLS_PFX/);
    expect(problems({ ...base, MI_TRANSPORT: "https", MI_TLS_CERT: "c.pem" }).join()).toMatch(/MI_TLS_PFX/);
    const c = parseConfig({ ...base, MI_TRANSPORT: "https", MI_TLS_PFX: "data/tls/server.pfx" }, "/inst");
    expect(c.secure).toBe(true);
    expect(c.tls.pfx).toBe(resolve("/inst", "data/tls/server.pfx"));
  });

  it("proxy exige proxies confiáveis e é seguro só com origem https", () => {
    expect(problems({ ...base, MI_TRANSPORT: "proxy" }).join()).toMatch(/MI_TRUSTED_PROXIES/);
    const http = parseConfig({ ...base, MI_TRANSPORT: "proxy", MI_TRUSTED_PROXIES: "10.0.0.5/32" }, "/i");
    expect(http.secure).toBe(false);
    const https = parseConfig(
      {
        ...base,
        MI_TRANSPORT: "proxy",
        MI_TRUSTED_PROXIES: "10.0.0.5/32, ::1/128",
        MI_PUBLIC_ORIGIN: "https://intranet.org.local/",
      },
      "/i",
    );
    expect(https.secure).toBe(true);
    expect(https.publicOrigin).toBe("https://intranet.org.local");
    expect(https.trustedProxies).toEqual(["10.0.0.5/32", "::1/128"]);
  });

  it("ignora variáveis que não são MI_*", () => {
    expect(() => parseConfig({ ...base, PATH: "x" }, "/i")).not.toThrow();
  });
});
