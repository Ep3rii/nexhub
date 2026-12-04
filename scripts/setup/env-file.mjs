// Leitura e escrita do `.env` e permissões restritas de arquivos (T047).

import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { IS_WINDOWS, run, runOrFail, SERVICE_USER, SetupError } from "./util.mjs";

/** Segredo de 32 bytes em base64url (43 caracteres), formato exigido por contracts/config.md. */
export function newSecret() {
  return randomBytes(32).toString("base64url");
}

export function readEnvFile(path) {
  if (!existsSync(path)) return null;
  return parseEnv(readFileSync(path, "utf8"));
}

function quote(value) {
  const v = String(value);
  if (/[\r\n]/.test(v)) throw new SetupError("Valores do .env não podem ter quebra de linha.");
  if (/^[A-Za-z0-9_./:,@+-]*$/.test(v)) return v;
  if (!v.includes("'")) return `'${v}'`;
  // entre aspas duplas o Node interpreta a sequência barra-n (o "\new" de C:\certs\new.pfx
  // viraria uma quebra de linha); a crase guarda o valor exatamente como está
  if (!v.includes("`")) return `\`${v}\``;
  throw new SetupError("Valor do .env com aspas simples e crase ao mesmo tempo não é suportado.");
}

const HEADER = `# Modelo Intranet — configuração (contracts/config.md).
# Gerado pelo "node setup.mjs install". Contém segredos: não copie nem compartilhe.
`;

/** Grava o `.env` de forma atômica (arquivo temporário + rename), já com permissões restritas. */
export function writeEnvFile(path, values, perms) {
  const body = Object.entries(values)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${quote(v)}`)
    .join("\n");
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${HEADER}${body}\n`, { mode: 0o600 });
  restrictFile(tmp, perms);
  renameSync(tmp, path);
}

/** Atualiza só as chaves informadas, preservando o restante do arquivo. */
export function updateEnvFile(path, changes, perms) {
  const current = readEnvFile(path);
  if (!current)
    throw new SetupError(`Arquivo ${path} não encontrado. Rode "node setup.mjs install" primeiro.`);
  const next = { ...current };
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  writeEnvFile(path, next, perms);
}

// ------------------------------------------------------------------ permissões

/**
 * Quem recebe acesso: a conta do serviço (padrão) ou, com `--skip-service` (testes, contêiner),
 * o próprio usuário que roda o instalador.
 */
export function permsFor(skipService) {
  return { serviceAccount: !skipService };
}

const SID = { localService: "*S-1-5-19", administrators: "*S-1-5-32-544", system: "*S-1-5-18" };

function windowsGrantee(perms) {
  if (perms.serviceAccount) return SID.localService;
  const user = process.env.USERDOMAIN
    ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
    : process.env.USERNAME;
  return user;
}

/** Arquivo legível só pela conta do serviço (e administradores). */
export function restrictFile(path, perms) {
  if (IS_WINDOWS) {
    runOrFail(
      "icacls",
      [
        path,
        "/inheritance:r",
        "/grant:r",
        // a conta do serviço só lê; sem serviço, quem instalou é o dono e precisa poder trocar o arquivo
        `${windowsGrantee(perms)}:${perms.serviceAccount ? "(R)" : "(F)"}`,
        `${SID.administrators}:(F)`,
        `${SID.system}:(F)`,
      ],
      `Restringir as permissões de ${path}`,
    );
    return;
  }
  chmodSync(path, 0o600);
  if (perms.serviceAccount) runOrFail("chown", [`${SERVICE_USER}:${SERVICE_USER}`, path], `chown de ${path}`);
}

/** Diretório de dados: escrita só para a conta do serviço; filhos herdam (Windows). */
export function restrictDataDir(dir, perms) {
  if (IS_WINDOWS) {
    runOrFail(
      "icacls",
      [
        dir,
        "/inheritance:r",
        "/grant:r",
        `${windowsGrantee(perms)}:(OI)(CI)(M)`,
        `${SID.administrators}:(OI)(CI)(F)`,
        `${SID.system}:(OI)(CI)(F)`,
      ],
      `Restringir as permissões de ${dir}`,
    );
    // reaplica a herança nos arquivos que já existiam
    run("icacls", [`${dir}\\*`, "/reset", "/T", "/C", "/Q"]);
    return;
  }
  chmodSync(dir, 0o700);
  if (perms.serviceAccount)
    runOrFail("chown", ["-R", `${SERVICE_USER}:${SERVICE_USER}`, dir], `chown de ${dir}`);
}
