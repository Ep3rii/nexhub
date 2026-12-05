import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, normalize, resolve, sep } from "node:path";
import type { Context, Hono, MiddlewareHandler } from "hono";
import type {
  AppEnv,
  CoreContext,
  PublicCache,
  PublicFileMount,
  RegisteredPublicFiles,
  SessionInfo,
} from "../modules/types.ts";
import { readSessionToken } from "./session-middleware.ts";

// Contrato: specs/002-site-builder/contracts/api.md, "Arquivos públicos fora de `/api`", e
// module-contract.md da 001 ("Extensões da fase 002"). O núcleo não conhece os módulos: monta a
// rota, valida o nome, resolve a sessão e aplica os cabeçalhos fixos; o acesso é do módulo.

const MOUNT_RE = /^(\/[a-z0-9][a-z0-9-]{0,39}){1,4}$/;
/** Caminhos do núcleo que nenhum `mount` pode ocupar. */
const RESERVED = ["/api", "/assets", "/index.html"];
const YEAR = 31_536_000;

/** Confere os `mount` declarados (formato, reservados, repetidos, `dir` dentro de data/). */
export function validatePublicFiles(list: RegisteredPublicFiles[]): void {
  const seen = new Set<string>();
  for (const m of list) {
    const where = `publicFiles do módulo "${m.module}"`;
    if (!MOUNT_RE.test(m.mount)) throw new Error(`${where}: mount inválido "${m.mount}"`);
    if (RESERVED.some((r) => m.mount === r || m.mount.startsWith(`${r}/`))) {
      throw new Error(`${where}: mount reservado "${m.mount}"`);
    }
    for (const other of seen) {
      if (other === m.mount || other.startsWith(`${m.mount}/`) || m.mount.startsWith(`${other}/`)) {
        throw new Error(`${where}: mount "${m.mount}" sobrepõe "${other}"`);
      }
    }
    seen.add(m.mount);
    if (!(m.namePattern instanceof RegExp)) throw new Error(`${where}: namePattern ausente`);
    if (m.kind === "dir") {
      const d = normalize(m.dir);
      if (!m.dir || isAbsolute(m.dir) || d.startsWith("..") || d === "." || /[\\]/.test(m.dir)) {
        throw new Error(`${where}: dir deve ficar dentro de data/ ("${m.dir}")`);
      }
    } else if (m.kind !== "generated") {
      throw new Error(`${where}: variante desconhecida`);
    }
  }
}

/** O `mount` que contém o caminho (prefixo seguido de `/`), se houver. */
export function mountFor<T extends { mount: string }>(list: readonly T[], path: string): T | undefined {
  return list.find((m) => path.startsWith(`${m.mount}/`));
}

/** Cabeçalhos de segurança fixos por variante (Princípio I), presentes em toda resposta. */
function securityHeaders(m: PublicFileMount): Record<string, string> {
  const h: Record<string, string> = {
    "Content-Security-Policy":
      m.kind === "dir"
        ? "default-src 'none'; frame-ancestors 'none'; sandbox"
        : "default-src 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "same-origin",
  };
  if (m.kind === "dir") h["Content-Disposition"] = "inline";
  return h;
}

function cacheHeaders(m: PublicFileMount, cache: PublicCache): Record<string, string> {
  if (cache === "no-store") return { "Cache-Control": "no-store", Vary: "Cookie" };
  // arquivos de envio (dir) podem ser restritos noutro momento: cache só no navegador
  const who = m.kind === "dir" ? "private" : "public";
  return { "Cache-Control": `${who}, max-age=${YEAR}, immutable` };
}

/**
 * Substitui o `secureHeaders` global: nos caminhos de um `mount`, passa direto e, depois da
 * resposta (inclusive `404`, `503` e erros), grava os cabeçalhos fixos do `mount`, que o
 * conjunto global sobrescreveria (CSP `sandbox`).
 */
export function publicFilesHeaders(
  list: readonly RegisteredPublicFiles[],
  global: MiddlewareHandler<AppEnv>,
  opts: { hsts?: string | false } = {},
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const m = mountFor(list, c.req.path);
    if (!m) return global(c, next);
    await next();
    for (const [k, v] of Object.entries(securityHeaders(m))) c.res.headers.set(k, v);
    // o HSTS do conjunto global não se perde nos `mount` (só em instalação HTTPS)
    if (opts.hsts) c.res.headers.set("Strict-Transport-Security", opts.hsts);
    if (c.res.status !== 200) {
      c.res.headers.set("Cache-Control", "no-store");
      c.res.headers.delete("Vary");
    }
  };
}

/** Sessão do cookie com as mesmas regras de /api; os dois canais valem aqui. Não grava cookie. */
async function sessionOf(c: Context<AppEnv>, ctx: CoreContext): Promise<SessionInfo | null> {
  const token = readSessionToken(c, ctx.config);
  if (!token) return null;
  return ctx.providers.sessionResolver.resolve(token, ctx.clock());
}

function notFound(c: Context<AppEnv>): Response {
  return c.body(null, 404, { "Cache-Control": "no-store" });
}

/** Lê só um arquivo regular dentro de `base`, sem seguir links (nem no arquivo nem no caminho). */
async function readRegularFile(base: string, name: string): Promise<Uint8Array | null> {
  const full = join(base, name);
  if (resolve(full) !== full || !full.startsWith(base + sep)) return null;
  try {
    const st = await lstat(full);
    if (!st.isFile()) return null;
    const realBase = await realpath(base);
    if ((await realpath(full)) !== join(realBase, name)) return null;
    // O_NOFOLLOW onde existe (POSIX): fecha a janela entre o lstat e a abertura
    const fh = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      if (!(await fh.stat()).isFile()) return null;
      return new Uint8Array(await fh.readFile());
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** Monta os `GET <mount>/:name` fora de /api (antes dos arquivos estáticos do frontend). */
export function mountPublicFiles(
  app: Hono<AppEnv>,
  ctx: CoreContext,
  list: readonly RegisteredPublicFiles[],
): void {
  for (const m of list) {
    // sem `g`/`y`: `test` não guarda estado entre requisições
    const pattern = new RegExp(m.namePattern.source, m.namePattern.flags.replace(/[gy]/g, ""));
    const base = m.kind === "dir" ? resolve(ctx.config.dataDir, m.dir) : "";
    app.get(`${m.mount}/:name`, async (c) => {
      const name = c.req.param("name");
      if (!name || !pattern.test(name) || /[/\\]|\.\./.test(name)) return notFound(c);
      const session = await sessionOf(c, ctx);
      if (m.kind === "dir") {
        const found = await m.lookup(name, session);
        if (!found) return notFound(c);
        const bytes = await readRegularFile(base, name);
        if (!bytes) return notFound(c);
        return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
          "Content-Type": found.contentType,
          ...cacheHeaders(m, found.cache),
        });
      }
      const out = m.produce(name, session);
      if (!out) return notFound(c);
      return c.body(out.body as string, 200, {
        "Content-Type": out.contentType,
        ...cacheHeaders(m, out.cache),
      });
    });
    // o resto do espaço do `mount` (outros métodos, subpastas, nome vazio) é sempre 404 e
    // nunca cai nos arquivos estáticos do frontend
    app.all(`${m.mount}/*`, (c) => notFound(c));
  }
}
