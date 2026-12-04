import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { BackupKeyring } from "@nexhub/shared";
import { afterEach, describe, expect, it } from "vitest";
import { openVault } from "../src/core/crypto/backup-keyring.ts";
import { verifyPassword } from "../src/core/crypto/password.ts";
import {
  ADMIN_PASSWORD,
  BACKUP_PASSWORD,
  freePort,
  nonInteractiveArgs,
  openDb,
  PASSWORD_ENV,
  runSetup,
  TLS_FIXTURES,
  tempRoot,
} from "./helpers/setup.ts";

// T040: install --non-interactive num diretório temporário (FR-002/003).

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});
function tmp() {
  const t = tempRoot();
  cleanups.push(t.cleanup);
  return t.root;
}

/** Argumentos para https: troca transporte e origem dos argumentos padrão. */
function httpsArgs(port: number, tls: string[]) {
  return nonInteractiveArgs(port, [
    "--transport=https",
    ...tls,
    `--public-origin=https://localhost:${port}`,
  ]).filter((a) => a !== "--transport=http" && a !== "--public-origin=http://intranet.test:8020");
}

describe("setup.mjs install --non-interactive", () => {
  it("gera .env válido, aplica migrações, cria admin e keyring, sem imprimir segredos", async () => {
    const root = tmp();
    const run = runSetup(root, nonInteractiveArgs(await freePort()), PASSWORD_ENV);
    expect(run.status, run.output).toBe(0);

    const env = parseEnv(readFileSync(join(root, ".env"), "utf8"));
    expect(env.NEXHUB_TRANSPORT).toBe("http");
    expect(env.NEXHUB_PUBLIC_ORIGIN).toBe("http://intranet.test:8020");
    expect(env.NEXHUB_DATA_DIR).toBe("./data");
    expect(env.NEXHUB_SESSION_SECRET).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(env.NEXHUB_BACKUP_SIGNING_SEED).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(env.NEXHUB_SESSION_SECRET).not.toBe(env.NEXHUB_BACKUP_SIGNING_SEED);
    if (process.platform !== "win32") expect(statSync(join(root, ".env")).mode & 0o777).toBe(0o600);

    // nenhum segredo nem senha na saída
    for (const secret of [
      env.NEXHUB_SESSION_SECRET,
      env.NEXHUB_BACKUP_SIGNING_SEED,
      ADMIN_PASSWORD,
      BACKUP_PASSWORD,
    ]) {
      expect(run.output).not.toContain(secret);
    }
    expect(run.output).toContain("http://intranet.test:8020/#/admin");
    expect(run.output).toMatch(/HTTP sem criptografia/);

    const db = openDb(root);
    try {
      const admins = db
        .prepare(
          `SELECT u.username, u.display_name, u.password_hash, r.is_system
             FROM access_users u JOIN access_roles r ON r.id = u.role_id`,
        )
        .all() as Array<{ username: string; display_name: string; password_hash: string; is_system: number }>;
      expect(admins).toHaveLength(1);
      expect(admins[0]).toMatchObject({ username: "admin", display_name: "Administradora", is_system: 1 });
      expect((await verifyPassword(ADMIN_PASSWORD, admins[0]?.password_hash ?? "")).ok).toBe(true);

      const setting = (key: string) =>
        JSON.parse(
          (db.prepare("SELECT value FROM system_settings WHERE key = ?").get(key) as { value: string }).value,
        );
      expect(setting("site.name")).toBe("Intranet Teste");
      const keyring = setting("backup.keyring") as BackupKeyring;
      expect((await openVault(keyring, BACKUP_PASSWORD)).size).toBe(1);
      await expect(openVault(keyring, "outra-senha-qualquer-123")).rejects.toThrow();
    } finally {
      db.close();
    }
  });

  it("recusa senha de backup com menos de 12 caracteres sem gravar nada", async () => {
    const root = tmp();
    const run = runSetup(root, nonInteractiveArgs(await freePort()), {
      ...PASSWORD_ENV,
      NEXHUB_SETUP_BACKUP_PASSWORD: "curta-123",
    });
    expect(run.status).toBe(1);
    expect(run.output).toMatch(/mínimo 12 caracteres/);
    expect(existsSync(join(root, ".env"))).toBe(false);
    expect(existsSync(join(root, "data"))).toBe(false);
  });

  it("recusa senha de administrador fora da política (código 1, campo indicado)", async () => {
    const root = tmp();
    const run = runSetup(root, nonInteractiveArgs(await freePort()), {
      ...PASSWORD_ENV,
      NEXHUB_SETUP_ADMIN_PASSWORD: "curta",
    });
    expect(run.status).toBe(1);
    expect(run.output).toMatch(/admin\.password/);
    // falha no bootstrap desfaz o que foi gravado
    expect(existsSync(join(root, ".env"))).toBe(false);
    expect(existsSync(join(root, "data"))).toBe(false);
  });

  it("exige as opções e as senhas por variável de ambiente", () => {
    const root = tmp();
    const run = runSetup(root, ["install", "--non-interactive", "--skip-service"]);
    expect(run.status).toBe(1);
    expect(run.output).toContain("--site-name");
    expect(run.output).toContain("NEXHUB_SETUP_ADMIN_PASSWORD");
    expect(existsSync(join(root, ".env"))).toBe(false);
  });

  it("em https copia o PFX para data/tls e aponta o .env para a cópia", async () => {
    const root = tmp();
    const port = await freePort();
    const run = runSetup(root, httpsArgs(port, [`--tls-pfx=${join(TLS_FIXTURES, "server.pfx")}`]), {
      ...PASSWORD_ENV,
      NEXHUB_SETUP_TLS_PASSPHRASE: "teste-pfx",
    });
    expect(run.status, run.output).toBe(0);
    expect(run.output).not.toContain("teste-pfx");
    const env = parseEnv(readFileSync(join(root, ".env"), "utf8"));
    expect(env.NEXHUB_TLS_PFX).toBe("./data/tls/server.pfx");
    expect(env.NEXHUB_TLS_PFX_PASSPHRASE).toBe("teste-pfx");
    expect(readFileSync(join(root, "data/tls/server.pfx"))).toEqual(
      readFileSync(join(TLS_FIXTURES, "server.pfx")),
    );
    expect(run.output).not.toMatch(/HTTP sem criptografia/);
  });

  it("recusa certificado vencido antes de gravar qualquer arquivo", async () => {
    const root = tmp();
    const run = runSetup(
      root,
      httpsArgs(await freePort(), [
        `--tls-cert=${join(TLS_FIXTURES, "expired.crt")}`,
        `--tls-key=${join(TLS_FIXTURES, "expired.key")}`,
      ]),
      PASSWORD_ENV,
    );
    expect(run.status).toBe(1);
    expect(run.output).toMatch(/expirou/);
    expect(existsSync(join(root, ".env"))).toBe(false);
  });

  it("recusa porta ocupada", async () => {
    const srv = createServer();
    await new Promise<void>((r) => srv.listen(0, "0.0.0.0", () => r()));
    const port = (srv.address() as { port: number }).port;
    try {
      const run = runSetup(tmp(), nonInteractiveArgs(port), PASSWORD_ENV);
      expect(run.status).toBe(1);
      expect(run.output).toMatch(/já está em uso/);
    } finally {
      srv.close();
    }
  });

  it("--update-tls troca o certificado mantendo os segredos", async () => {
    const root = tmp();
    const port = await freePort();
    const first = runSetup(
      root,
      httpsArgs(port, [
        `--tls-cert=${join(TLS_FIXTURES, "server.crt")}`,
        `--tls-key=${join(TLS_FIXTURES, "server.key")}`,
      ]),
      PASSWORD_ENV,
    );
    expect(first.status, first.output).toBe(0);
    const before = parseEnv(readFileSync(join(root, ".env"), "utf8"));

    const bad = runSetup(root, [
      "install",
      "--update-tls",
      "--skip-service",
      `--tls-cert=${join(TLS_FIXTURES, "server.crt")}`,
      `--tls-key=${join(TLS_FIXTURES, "other.key")}`,
    ]);
    expect(bad.status).toBe(1);
    expect(bad.output).toMatch(/não corresponde|inválidos/);

    const ok = runSetup(
      root,
      ["install", "--update-tls", "--skip-service", `--tls-pfx=${join(TLS_FIXTURES, "server.pfx")}`],
      {
        NEXHUB_SETUP_TLS_PASSPHRASE: "teste-pfx",
      },
    );
    expect(ok.status, ok.output).toBe(0);
    const after = parseEnv(readFileSync(join(root, ".env"), "utf8"));
    expect(after.NEXHUB_TLS_PFX).toBe("./data/tls/server.pfx");
    expect(after.NEXHUB_TLS_CERT).toBeUndefined();
    expect(after.NEXHUB_SESSION_SECRET).toBe(before.NEXHUB_SESSION_SECRET);
    expect(after.NEXHUB_BACKUP_SIGNING_SEED).toBe(before.NEXHUB_BACKUP_SIGNING_SEED);
  });
});

describe("setup.mjs install --update-tls numa instalação http (T119)", () => {
  it("passa para https: grava transporte, certificado, origem https e redirecionamento", async () => {
    const root = tmp();
    const port = await freePort();
    const first = runSetup(root, nonInteractiveArgs(port), PASSWORD_ENV);
    expect(first.status, first.output).toBe(0);
    const before = parseEnv(readFileSync(join(root, ".env"), "utf8"));

    const run = runSetup(
      root,
      [
        "install",
        "--update-tls",
        "--non-interactive",
        "--skip-service",
        `--tls-pfx=${join(TLS_FIXTURES, "server.pfx")}`,
        "--http-redirect-port=8081",
      ],
      { NEXHUB_SETUP_TLS_PASSPHRASE: "teste-pfx" },
    );
    expect(run.status, run.output).toBe(0);
    expect(run.output).not.toContain("teste-pfx");
    const after = parseEnv(readFileSync(join(root, ".env"), "utf8"));
    expect(after.NEXHUB_TRANSPORT).toBe("https");
    expect(after.NEXHUB_TLS_PFX).toBe("./data/tls/server.pfx");
    expect(after.NEXHUB_TLS_PFX_PASSPHRASE).toBe("teste-pfx");
    expect(after.NEXHUB_HTTP_REDIRECT_PORT).toBe("8081");
    // http://intranet.test:8020 → https na porta do servidor
    expect(after.NEXHUB_PUBLIC_ORIGIN).toBe(`https://intranet.test:${port}`);
    expect(after.NEXHUB_SESSION_SECRET).toBe(before.NEXHUB_SESSION_SECRET);
    expect(after.NEXHUB_BACKUP_SIGNING_SEED).toBe(before.NEXHUB_BACKUP_SIGNING_SEED);
  });

  it("aceita --public-origin https explícita e recusa certificado inválido sem gravar", async () => {
    const root = tmp();
    const first = runSetup(root, nonInteractiveArgs(await freePort()), PASSWORD_ENV);
    expect(first.status, first.output).toBe(0);
    const original = readFileSync(join(root, ".env"), "utf8");

    const bad = runSetup(root, [
      "install",
      "--update-tls",
      "--non-interactive",
      "--skip-service",
      `--tls-cert=${join(TLS_FIXTURES, "expired.crt")}`,
      `--tls-key=${join(TLS_FIXTURES, "expired.key")}`,
    ]);
    expect(bad.status).toBe(1);
    expect(readFileSync(join(root, ".env"), "utf8")).toBe(original);

    const ok = runSetup(root, [
      "install",
      "--update-tls",
      "--non-interactive",
      "--skip-service",
      `--tls-cert=${join(TLS_FIXTURES, "server.crt")}`,
      `--tls-key=${join(TLS_FIXTURES, "server.key")}`,
      "--public-origin=https://nexhub.test",
    ]);
    expect(ok.status, ok.output).toBe(0);
    const env = parseEnv(readFileSync(join(root, ".env"), "utf8"));
    expect(env.NEXHUB_TRANSPORT).toBe("https");
    expect(env.NEXHUB_PUBLIC_ORIGIN).toBe("https://nexhub.test");
    expect(env.NEXHUB_TLS_CERT).toBe("./data/tls/server.crt");
    expect(env.NEXHUB_HTTP_REDIRECT_PORT).toBeUndefined();
  });
});
