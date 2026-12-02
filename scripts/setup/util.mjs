// Utilitários do instalador. JavaScript puro, sem dependências: roda no servidor antes de
// qualquer `npm install` (contracts/cli.md).

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { hostname } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const SERVICE_NAME = "modelo-intranet";
export const SERVICE_USER = "modelo-intranet";
export const MIN_NODE_MAJOR = 26;
export const IS_WINDOWS = process.platform === "win32";

/** Códigos de saída (contracts/cli.md). */
export const EXIT = { ok: 0, error: 1, privilege: 2 };

/** Erro de validação ou operação: mensagem em pt-BR, saída 1. */
export class SetupError extends Error {
  constructor(message, fields = {}) {
    super(message);
    this.name = "SetupError";
    this.fields = fields;
  }
}

/** Falta de privilégio: saída 2 com o comando exato a repetir. */
export class PrivilegeError extends Error {
  constructor(command) {
    super(
      IS_WINDOWS
        ? `Este comando precisa de privilégio de Administrador.\nAbra o PowerShell como Administrador e rode:\n  ${command}`
        : `Este comando precisa de privilégio de root.\nRode:\n  sudo ${command}`,
    );
    this.name = "PrivilegeError";
    this.command = command;
  }
}

/** Raiz da instalação: onde ficam `setup.mjs`, `.env` e `dist/` (`MI_SETUP_ROOT` só nos testes). */
export function installRoot() {
  if (process.env.MI_SETUP_ROOT) return resolve(process.env.MI_SETUP_ROOT);
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

/**
 * No Windows a conta LocalService não lê pastas de perfil (C:\Users\<nome>\...), então um
 * serviço instalado ali, ou usando um node.exe instalado só para o usuário, não sobe.
 * Devolve os caminhos problemáticos (vazio fora do Windows).
 */
export function serviceUnreadablePaths(root = installRoot(), node = process.execPath) {
  if (!IS_WINDOWS || !process.env.USERPROFILE) return [];
  const usersDir = dirname(resolve(process.env.USERPROFILE)).toLowerCase();
  const publicDir = join(usersDir, "public").toLowerCase();
  const under = (p, dir) => p.startsWith(`${dir}${sep}`);
  return [root, node].filter((p) => {
    const lower = resolve(p).toLowerCase();
    return under(lower, usersDir) && !under(lower, publicDir);
  });
}

export function assertServiceReadable(root = installRoot()) {
  const bad = serviceUnreadablePaths(root);
  if (bad.length === 0) return;
  throw new SetupError(
    [
      "O serviço roda como LocalService, que não lê pastas de perfil de usuário:",
      ...bad.map((p) => `  ${p}`),
      String.raw`Extraia o pacote em C:\ModeloIntranet (ou outra pasta fora de C:\Users) e instale o Node.js`,
      String.raw`para todos os usuários (C:\Program Files\nodejs).`,
    ].join("\n"),
  );
}

/** Servidor empacotado (`dist/server.mjs`); no repositório, o fonte TypeScript. */
export function serverEntry(root = installRoot()) {
  const packaged = join(root, "dist", "server.mjs");
  if (existsSync(packaged)) return packaged;
  const source = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "apps",
    "server",
    "src",
    "main.ts",
  );
  if (existsSync(source)) return source;
  throw new SetupError(`Servidor não encontrado em ${packaged}. O pacote está completo?`);
}

/** Interpreta `--chave=valor`, `--chave valor` e `--flag`. */
export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    if (eq > 0) {
      flags[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--") && !BOOLEAN_FLAGS.has(a.slice(2))) {
      flags[a.slice(2)] = argv[++i];
    } else {
      flags[a.slice(2)] = true;
    }
  }
  return { positional, flags };
}
const BOOLEAN_FLAGS = new Set(["non-interactive", "update-tls", "skip-service", "help", "yes"]);

export function nodeMajor() {
  return Number(process.versions.node.split(".")[0]);
}

export function assertNodeVersion() {
  if (nodeMajor() < MIN_NODE_MAJOR) {
    throw new SetupError(
      `Node ${process.versions.node} encontrado; é preciso o Node ${MIN_NODE_MAJOR} ou mais novo (https://nodejs.org).`,
    );
  }
}

/** Executa um comando sem shell; devolve status e saídas. */
export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...opts });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error };
}

/** Executa e lança `SetupError` se falhar. */
export function runOrFail(cmd, args, what, opts = {}) {
  const r = run(cmd, args, opts);
  if (r.status !== 0) {
    const detail = (r.stderr || r.stdout || r.error?.message || "").trim().split("\n").slice(-3).join(" ");
    throw new SetupError(`${what} falhou${detail ? `: ${detail}` : "."}`);
  }
  return r;
}

export function isPrivileged() {
  if (IS_WINDOWS) return run("net", ["session"]).status === 0;
  return typeof process.getuid === "function" && process.getuid() === 0;
}

export function requirePrivilege(command) {
  if (!isPrivileged()) throw new PrivilegeError(command);
}

/** A porta está livre para escuta? */
export function portFree(port, host = "0.0.0.0") {
  return new Promise((done) => {
    const srv = createServer();
    srv.once("error", () => done(false));
    srv.listen(port, host, () => srv.close(() => done(true)));
  });
}

export function defaultHostname() {
  return hostname().toLowerCase();
}

// ------------------------------------------------------------------ saída

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
export const out = {
  info: (s) => console.log(s),
  ok: (s) => console.log(`${paint("32", "✓")} ${s}`),
  warn: (s) => console.log(`${paint("33", "!")} ${s}`),
  fail: (s) => console.log(`${paint("31", "✗")} ${s}`),
  title: (s) => console.log(`\n${paint("1", s)}`),
};

// ------------------------------------------------------------------ perguntas

export function createPrompter(input = process.stdin, output = process.stdout) {
  const rl = createInterface({ input, output, terminal: Boolean(output.isTTY) });
  let muted = false;
  const write = rl._writeToOutput?.bind(rl);
  if (write) {
    rl._writeToOutput = (s) => {
      if (!muted) write(s);
      else if (s.includes("\n")) write("\n");
    };
  }
  const ask = (question) => new Promise((done) => rl.question(question, (a) => done(a)));
  return {
    async text(label, def, validate) {
      for (;;) {
        const answer = (await ask(def ? `${label} [${def}]: ` : `${label}: `)).trim() || def || "";
        const problem = validate?.(answer);
        if (!problem) return answer;
        out.fail(problem);
      }
    },
    async choice(label, options, def) {
      return this.text(`${label} (${options.join("/")})`, def, (a) =>
        options.includes(a) ? null : `Escolha uma das opções: ${options.join(", ")}.`,
      );
    },
    async confirm(label, def = true) {
      const a = (await ask(`${label} [${def ? "S/n" : "s/N"}]: `)).trim().toLowerCase();
      return a === "" ? def : a === "s" || a === "sim" || a === "y";
    },
    /** Senha sem eco, com confirmação e validação. */
    async secret(label, validate) {
      for (;;) {
        muted = false;
        output.write(`${label}: `);
        muted = true;
        const first = await ask("");
        muted = false;
        const problem = validate?.(first);
        if (problem) {
          out.fail(problem);
          continue;
        }
        output.write("Confirme: ");
        muted = true;
        const second = await ask("");
        muted = false;
        if (first === second) return first;
        out.fail("As senhas não conferem.");
      }
    },
    close: () => rl.close(),
  };
}
