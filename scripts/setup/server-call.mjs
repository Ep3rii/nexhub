// Chamadas ao servidor empacotado nos modos `--bootstrap`, `--check-tls` e `--recover` (contracts/cli.md):
// o instalador não abre o banco nem lê certificados por conta própria.

import { installRoot, run, SetupError, serverEntry } from "./util.mjs";

function parseLastJson(stdout) {
  const line = stdout.trim().split("\n").filter(Boolean).at(-1);
  if (!line) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** Remove variáveis `NEXHUB_*` do ambiente herdado para que só o `.env` (ou `overrides`) valha. */
function childEnv(overrides = {}, extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("NEXHUB_")) env[k] = v;
  for (const [k, v] of Object.entries({ ...overrides, ...extra }))
    if (v !== undefined && v !== "") env[k] = v;
  return env;
}

function callServer(mode, { envFile, overrides, input, extraEnv, args = [], root = installRoot(), entry }) {
  const r = run(process.execPath, [entry ?? serverEntry(root), `--env=${envFile}`, mode, ...args], {
    cwd: root,
    env: childEnv(overrides, extraEnv),
    input: input === undefined ? undefined : JSON.stringify(input),
    maxBuffer: 4 * 1024 * 1024,
  });
  if (r.status === 78) {
    throw new SetupError(r.stderr.trim() || "Configuração inválida.");
  }
  const result = parseLastJson(r.stdout);
  if (!result) {
    throw new SetupError(
      `O servidor não respondeu ao modo ${mode} (código ${r.status}). ${r.stderr.trim().split("\n").at(-1) ?? ""}`,
    );
  }
  return result;
}

/**
 * Valida a configuração completa e o certificado sem gravar nada: `overrides` são as variáveis
 * `NEXHUB_*` pretendidas (o servidor as prefere ao `.env`).
 */
export function checkTls({ envFile, overrides = {}, root }) {
  const result = callServer("--check-tls", { envFile, overrides, root });
  if (!result.ok) throw new SetupError(result.message ?? "Certificado inválido.", { tls: result.message });
  return result;
}

/** Migrações + administrador + nome do site + keyring de backup (idempotente). */
export function bootstrap({ envFile, input, noDrop, root, entry }) {
  const result = callServer("--bootstrap", {
    envFile,
    input,
    root,
    entry,
    extraEnv: noDrop ? { NEXHUB_BOOTSTRAP_NO_DROP: "1" } : {},
  });
  if (!result.ok) throw new SetupError(result.message ?? "Falha no bootstrap.", result.fields ?? {});
  return result;
}

/** Recuperação local (`--recover <comando>`): o servidor abre o banco, aplica e audita. */
export function recover({ envFile, command, user, noDrop, root, entry }) {
  const result = callServer("--recover", {
    envFile,
    root,
    entry,
    args: [command, ...(user ? [`--user=${user}`] : [])],
    extraEnv: noDrop ? { NEXHUB_BOOTSTRAP_NO_DROP: "1" } : {},
  });
  if (!result.ok) throw new SetupError(result.message ?? "Falha na recuperação.", result.fields ?? {});
  return result;
}
