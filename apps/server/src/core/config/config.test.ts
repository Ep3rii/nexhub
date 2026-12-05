import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "./index.ts";

const SECRET = "a".repeat(43);
const base = {
  NEXHUB_TRANSPORT: "http",
  NEXHUB_PUBLIC_ORIGIN: "http://localhost:8020",
  NEXHUB_SESSION_SECRET: SECRET,
  NEXHUB_BACKUP_SIGNING_SEED: "b".repeat(43),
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
    expect(c.imageMaxBytes).toBe(5 * 1024 ** 2);
  });

  it("NEXHUB_IMAGE_MAX_BYTES aceita de 1 a 20 MiB (fase 002)", () => {
    const at = (v: number) => parseConfig({ ...base, NEXHUB_IMAGE_MAX_BYTES: String(v) }, "/inst");
    expect(at(1024 ** 2).imageMaxBytes).toBe(1024 ** 2);
    expect(at(20 * 1024 ** 2).imageMaxBytes).toBe(20 * 1024 ** 2);
    for (const v of [1024 ** 2 - 1, 20 * 1024 ** 2 + 1]) {
      expect(problems({ ...base, NEXHUB_IMAGE_MAX_BYTES: String(v) }).join()).toMatch(
        /NEXHUB_IMAGE_MAX_BYTES/,
      );
    }
  });

  it("exige origem pública em todos os modos", () => {
    const { NEXHUB_PUBLIC_ORIGIN: _, ...rest } = base;
    expect(problems(rest).join()).toMatch(/NEXHUB_PUBLIC_ORIGIN/);
    expect(problems({ ...base, NEXHUB_PUBLIC_ORIGIN: "http://x/painel" }).join()).toMatch(/origem/);
  });

  it("recusa segredos fracos e transporte desconhecido", () => {
    expect(problems({ ...base, NEXHUB_SESSION_SECRET: "curto" }).join()).toMatch(/NEXHUB_SESSION_SECRET/);
    expect(problems({ ...base, NEXHUB_TRANSPORT: "ftp" }).join()).toMatch(/NEXHUB_TRANSPORT/);
  });

  it("https exige certificado PFX ou par PEM", () => {
    expect(problems({ ...base, NEXHUB_TRANSPORT: "https" }).join()).toMatch(/NEXHUB_TLS_PFX/);
    expect(problems({ ...base, NEXHUB_TRANSPORT: "https", NEXHUB_TLS_CERT: "c.pem" }).join()).toMatch(
      /NEXHUB_TLS_PFX/,
    );
    const c = parseConfig(
      { ...base, NEXHUB_TRANSPORT: "https", NEXHUB_TLS_PFX: "data/tls/server.pfx" },
      "/inst",
    );
    expect(c.secure).toBe(true);
    expect(c.tls.pfx).toBe(resolve("/inst", "data/tls/server.pfx"));
  });

  it("proxy exige proxies confiáveis e é seguro só com origem https", () => {
    expect(problems({ ...base, NEXHUB_TRANSPORT: "proxy" }).join()).toMatch(/NEXHUB_TRUSTED_PROXIES/);
    const http = parseConfig(
      { ...base, NEXHUB_TRANSPORT: "proxy", NEXHUB_TRUSTED_PROXIES: "10.0.0.5/32" },
      "/i",
    );
    expect(http.secure).toBe(false);
    const https = parseConfig(
      {
        ...base,
        NEXHUB_TRANSPORT: "proxy",
        NEXHUB_TRUSTED_PROXIES: "10.0.0.5/32, ::1/128",
        NEXHUB_PUBLIC_ORIGIN: "https://nexhub.org.local/",
      },
      "/i",
    );
    expect(https.secure).toBe(true);
    expect(https.publicOrigin).toBe("https://nexhub.org.local");
    expect(https.trustedProxies).toEqual(["10.0.0.5/32", "::1/128"]);
  });

  it("ignora variáveis que não são NEXHUB_*", () => {
    expect(() => parseConfig({ ...base, PATH: "x" }, "/i")).not.toThrow();
  });
});
