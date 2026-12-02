// Cópia do certificado para `MI_DATA_DIR/tls/` com permissões restritas (T047).

import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { restrictFile } from "./env-file.mjs";
import { SetupError } from "./util.mjs";

/** Origem do certificado informada pelo usuário: `{ pfx }` ou `{ cert, key }`. */
export function tlsSourceFromFlags(flags) {
  const pfx = typeof flags["tls-pfx"] === "string" ? flags["tls-pfx"] : undefined;
  const cert = typeof flags["tls-cert"] === "string" ? flags["tls-cert"] : undefined;
  const key = typeof flags["tls-key"] === "string" ? flags["tls-key"] : undefined;
  if (pfx && (cert || key))
    throw new SetupError("Informe --tls-pfx ou o par --tls-cert/--tls-key, não ambos.");
  if (pfx) return { pfx: resolve(pfx) };
  if (cert || key) {
    if (!cert || !key) throw new SetupError("Informe o par completo: --tls-cert e --tls-key.");
    return { cert: resolve(cert), key: resolve(key) };
  }
  return null;
}

export function assertTlsSourceReadable(source) {
  for (const p of Object.values(source)) {
    if (!existsSync(p)) throw new SetupError(`Arquivo de certificado não encontrado: ${p}`);
  }
}

/** Variáveis `MI_TLS_*` apontando para os arquivos de origem (validação antes de copiar). */
export function tlsEnvForSource(source, passphrase) {
  return source.pfx
    ? { MI_TLS_PFX: source.pfx, MI_TLS_PFX_PASSPHRASE: passphrase || undefined }
    : { MI_TLS_CERT: source.cert, MI_TLS_KEY: source.key };
}

/**
 * Copia para `<dataDir>/tls/` e devolve as variáveis `MI_TLS_*` do `.env`, com caminhos
 * relativos à raiz quando o diretório de dados está dentro dela.
 */
export function installTls({ source, passphrase, dataDir, root, perms }) {
  const dir = join(dataDir, "tls");
  mkdirSync(dir, { recursive: true });
  const envPath = (p) => {
    const rel = relative(root, p);
    return rel && !rel.startsWith("..") && !isAbsolute(rel) ? `./${rel.replaceAll("\\", "/")}` : p;
  };
  if (source.pfx) {
    const target = join(dir, "server.pfx");
    copyFileSync(source.pfx, target);
    restrictFile(target, perms);
    return {
      MI_TLS_PFX: envPath(target),
      MI_TLS_PFX_PASSPHRASE: passphrase || undefined,
      MI_TLS_CERT: undefined,
      MI_TLS_KEY: undefined,
    };
  }
  const cert = join(dir, "server.crt");
  const key = join(dir, "server.key");
  copyFileSync(source.cert, cert);
  copyFileSync(source.key, key);
  restrictFile(cert, perms);
  restrictFile(key, perms);
  return {
    MI_TLS_CERT: envPath(cert),
    MI_TLS_KEY: envPath(key),
    MI_TLS_PFX: undefined,
    MI_TLS_PFX_PASSPHRASE: undefined,
  };
}
