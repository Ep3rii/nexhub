import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Action, Scope } from "@nexhub/shared";
import type { Config } from "../../src/core/config/index.ts";
import { DbHandle } from "../../src/core/db/connection.ts";
import { buildApp } from "../../src/core/http/app.ts";
import { type Logger, silentLogger } from "../../src/core/log/index.ts";
import { bootCore, type Core } from "../../src/core/modules/registry.ts";
import type { AuthUser, CoreContext, ServerModule, SessionChannel } from "../../src/core/modules/types.ts";
import { type ModuleOptions, productModules } from "../../src/modules/index.ts";
import type { AccessService, SessionService } from "../../src/modules/service-contracts.ts";
import { testDocumentsModule } from "./test-documents.ts";

/** Senha válida pela política, usada por todos os usuários de teste. */
export const TEST_PASSWORD = "Correta-Cavalo-Bateria-9";
/** Hash falso e rápido: os testes de API não pagam o scrypt de produção (testado em T017). */
const fakeHash = async (p: string) => `scrypt$test$${Buffer.from(p).toString("base64url")}`;

/** Senhas rápidas compatíveis com `fakeHash`; `calls` conta verificações (FR-013: nenhuma no bloqueio). */
export const fakePasswords = {
  calls: 0,
  hash: fakeHash,
  async verify(p: string, stored: string) {
    fakePasswords.calls += 1;
    return { ok: stored === (await fakeHash(p)), needsRehash: false };
  },
  async dummy(_p: string) {
    fakePasswords.calls += 1;
  },
};

export function testConfig(overrides: Partial<Config> = {}): Config {
  const base: Config = {
    // cada app de teste tem a própria pasta de dados (backups, tmp)
    dataDir: mkdtempSync(join(tmpdir(), "nexhub-test-")),
    host: "127.0.0.1",
    port: 0,
    transport: "http",
    tls: {},
    trustedProxies: [],
    publicOrigin: "http://nexhub.test",
    secure: false,
    sessionSecret: "s".repeat(64),
    backupSigningSeed: "A".repeat(43), // 32 bytes em base64url
    logLevel: "error",
    uploadMaxBytes: 1024 ** 3,
    imageMaxBytes: 5 * 1024 ** 2,
  };
  const merged = { ...base, ...overrides };
  if (overrides.secure === undefined) {
    merged.secure =
      merged.transport === "https" ||
      (merged.transport === "proxy" && merged.publicOrigin.startsWith("https://"));
  }
  return merged;
}

export interface GrantSpec {
  resource: string;
  action: Action;
  scope: Scope;
  /** Omitido = todas as áreas; lista (mesmo vazia) = só essas áreas. */
  areaIds?: number[];
}

export interface TestSession {
  token: string;
  sessionId: string;
  csrfToken: string;
  user: AuthUser;
  channel: SessionChannel;
}

export interface RequestOptions {
  session?: TestSession;
  body?: unknown;
  /** Corpo binário (upload de backup), enviado como `application/octet-stream`. */
  rawBody?: Uint8Array;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  /** `null` remove o cabeçalho; padrão: a origem pública em métodos não-GET. */
  origin?: string | null;
  /**
   * `null` remove o cabeçalho; padrão: o token da sessão em métodos não-GET. Nos logins
   * (`POST /auth/login` e `POST /public/auth/login`), sem `csrf` explícito, o helper busca antes o
   * par pré-sessão no `GET …/csrf` correspondente e envia o cookie e o `X-CSRF-Token` (T051);
   * `csrf: null` desliga esse automático.
   */
  csrf?: string | null;
  /** URL base vista pelo servidor (ex.: `http://10.0.0.2:8020` atrás do proxy). */
  baseUrl?: string;
}

export interface TestAppOptions {
  config?: Partial<Config>;
  /** Opções dos módulos do produto (o hash falso do access é sempre aplicado). */
  moduleOptions?: Omit<ModuleOptions, "access">;
  modules?: ServerModule[];
  /** Módulos do produto desligados no teste, pelo nome (ex.: `["directory"]`). */
  without?: string[];
  now?: Date;
  remoteAddress?: string;
  /** Banco em arquivo dentro de `dataDir/db` (a restauração fecha e reabre o banco). */
  fileDb?: boolean;
  /** Logger do núcleo (padrão: descarta tudo); ex.: um `createLogger` com `sink` para conferir linhas. */
  logger?: Logger;
}

/** App em memória com SQLite temporário, módulos do produto + `test.documents` (T034). */
export async function createTestApp(opts: TestAppOptions = {}) {
  const config = testConfig(opts.config);
  let dbPath = ":memory:";
  if (opts.fileDb) {
    mkdirSync(join(config.dataDir, "db"), { recursive: true });
    dbPath = join(config.dataDir, "db", "app.sqlite");
  }
  const db = new DbHandle({ path: dbPath });
  let now = opts.now ?? new Date("2026-12-02T12:00:00Z");
  const core: Core = await bootCore({
    modules: [
      ...productModules({
        auth: { passwords: fakePasswords },
        ...opts.moduleOptions,
        access: { hash: fakeHash },
      }).filter((m) => !opts.without?.includes(m.name)),
      ...(opts.modules ?? [testDocumentsModule]),
    ],
    db,
    config,
    logger: opts.logger ?? silentLogger,
    clock: () => now,
  });
  const ctx: CoreContext = core.ctx;
  const app = buildApp(core, { remoteAddress: () => opts.remoteAddress ?? "127.0.0.1" });
  const access = () => ctx.service<AccessService>("access");
  let seq = 0;

  function createArea(name: string): number {
    const at = now.toISOString();
    const res = db
      .get()
      .prepare("INSERT INTO access_areas (name, created_at, updated_at) VALUES (?, ?, ?)")
      .run(name, at, at);
    return Number(res.lastInsertRowid);
  }

  function createRole(name: string, grants: GrantSpec[] = []): number {
    const c = db.get();
    const at = now.toISOString();
    const roleId = Number(
      c.prepare("INSERT INTO access_roles (name, created_at, updated_at) VALUES (?, ?, ?)").run(name, at, at)
        .lastInsertRowid,
    );
    for (const g of grants) {
      c.prepare(
        "INSERT INTO access_role_permissions (role_id, resource, action, scope, all_areas) VALUES (?, ?, ?, ?, ?)",
      ).run(roleId, g.resource, g.action, g.scope, g.areaIds === undefined ? 1 : 0);
      for (const areaId of g.areaIds ?? []) {
        c.prepare(
          "INSERT INTO access_role_permission_areas (role_id, resource, action, area_id) VALUES (?, ?, ?, ?)",
        ).run(roleId, g.resource, g.action, areaId);
      }
    }
    return roleId;
  }

  /** Cria usuário; `role` = "admin", id de perfil, ou concessões para um perfil novo. */
  async function createUser(
    o: { username?: string; role?: "admin" | number | GrantSpec[]; mustChangePassword?: boolean } = {},
  ): Promise<AuthUser> {
    seq += 1;
    const username = o.username ?? `user${seq}`;
    const role = o.role ?? [];
    const roleId =
      role === "admin"
        ? access().adminRoleId()
        : typeof role === "number"
          ? role
          : createRole(`Perfil ${seq}`, role);
    const { id } = await access().createUser({
      username,
      displayName: `Usuário ${seq}`,
      roleId,
      password: TEST_PASSWORD,
      mustChangePassword: o.mustChangePassword ?? false,
    });
    const user = access().getAuthUser(id);
    if (!user) throw new Error("usuário de teste não criado");
    return user;
  }

  /**
   * Sessão autenticada criada direto pelo serviço de sessão (sem a rota de login da US2).
   * `channel` padrão `"panel"`; `"site"` simula o login do site público (fase 002).
   */
  function loginAs(user: AuthUser, channel: SessionChannel = "panel"): TestSession {
    const s = ctx
      .service<SessionService>("auth")
      .create(user.id, { ip: "127.0.0.1", userAgent: "vitest", channel });
    return { token: s.token, sessionId: s.sessionId, csrfToken: s.csrfToken, user, channel };
  }

  async function userSession(
    o: Parameters<typeof createUser>[0] & { channel?: SessionChannel } = {},
  ): Promise<TestSession> {
    const { channel, ...userOpts } = o;
    return loginAs(await createUser(userOpts), channel);
  }

  /** Rota do par pré-sessão de cada login (T051; a do site entra com a T105). */
  const PRE_SESSION_ROUTES: Record<string, string> = {
    "/auth/login": "/auth/csrf",
    "/public/auth/login": "/public/auth/csrf",
  };

  /**
   * Busca o par pré-sessão como o navegador faria (mesma URL base, mesmos cabeçalhos de proxy).
   * Sem `200` (ex.: fora das faixas de IP), devolve `null` e o login segue sem o par, para a
   * recusa original aparecer.
   */
  async function preSessionPair(
    csrfPath: string,
    o: RequestOptions,
  ): Promise<{ cookie: string; token: string } | null> {
    const headers = new Headers();
    for (const [k, v] of new Headers(o.headers)) if (k.startsWith("x-forwarded-")) headers.set(k, v);
    const url = `${o.baseUrl ?? "http://127.0.0.1:8020"}/api/v1${csrfPath}`;
    const res = await app.request(url, { method: "GET", headers });
    if (res.status !== 200) return null;
    const { csrfToken } = (await res.json()) as { csrfToken: string };
    const setCookie = res.headers.getSetCookie().find((h) => /^(__Host-)?nexhub_precsrf=/.test(h));
    if (!setCookie) return null;
    return { cookie: setCookie.split(";")[0] as string, token: csrfToken };
  }

  async function request(method: string, path: string, o: RequestOptions = {}): Promise<Response> {
    const headers = new Headers(o.headers);
    const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method);
    if (o.session && !headers.has("cookie")) {
      const name = config.secure ? "__Host-nexhub_session" : "nexhub_session";
      headers.set("cookie", `${name}=${o.session.token}`);
    }
    const origin = o.origin === undefined ? (unsafe ? config.publicOrigin : null) : o.origin;
    if (origin !== null) headers.set("origin", origin);
    let csrf = o.csrf === undefined ? (unsafe ? o.session?.csrfToken : undefined) : o.csrf;
    const csrfPath = method === "POST" ? PRE_SESSION_ROUTES[path] : undefined;
    if (csrfPath && o.csrf === undefined) {
      // login sem `csrf` explícito: par pré-sessão automático, somado ao cookie que já houver
      csrf = undefined;
      const pair = await preSessionPair(csrfPath, o);
      if (pair) {
        const current = headers.get("cookie");
        headers.set("cookie", current ? `${current}; ${pair.cookie}` : pair.cookie);
        csrf = pair.token;
      }
    }
    if (csrf) headers.set("x-csrf-token", csrf);
    let body: string | Uint8Array | undefined;
    if (o.rawBody !== undefined) {
      headers.set("content-type", "application/octet-stream");
      body = o.rawBody;
    } else if (o.body !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(o.body);
    }
    const qs = o.query ? `?${new URLSearchParams(o.query)}` : "";
    const url = `${o.baseUrl ?? "http://127.0.0.1:8020"}/api/v1${path}${qs}`;
    return app.request(url, { method, headers, body: body as RequestInit["body"] });
  }

  return {
    app,
    core,
    ctx,
    db,
    config,
    clock: {
      now: () => now,
      advance(ms: number) {
        now = new Date(now.getTime() + ms);
      },
    },
    createArea,
    createRole,
    createUser,
    loginAs,
    userSession,
    request,
  };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

/** Substitui `:param` no caminho da rota. */
export function fillPath(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, (_m, k: string) => {
    const v = params[k];
    if (v === undefined) throw new Error(`Parâmetro ausente na fixture: ${k} (${path})`);
    return encodeURIComponent(v);
  });
}
