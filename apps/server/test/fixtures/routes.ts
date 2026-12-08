import type { AuthUser, CoreContext, RouteDefinition } from "../../src/core/modules/types.ts";
import type { AccessService, SessionService, SettingsService } from "../../src/modules/service-contracts.ts";
import { fakePasswords } from "../helpers/app.ts";
import { insertDocument } from "../helpers/test-documents.ts";
import { ACCESS_ROUTE_FIXTURES } from "./routes-access.ts";
import { BACKUP_ROUTE_FIXTURES } from "./routes-backup.ts";
import { DIRECTORY_ROUTE_FIXTURES } from "./routes-directory.ts";
import { SITE_ROUTE_FIXTURES } from "./routes-site.ts";

/**
 * Fixtures da varredura de autorização (T035, T114): dados válidos para exercitar cada rota
 * registrada. Ficam só no lado dos testes, fora do pacote de produção (`dist/server.mjs`).
 * A chave é `"MÉTODO /caminho"`, exatamente como a rota foi registrada (relativa a /api/v1).
 * A varredura falha se uma rota registrada não tiver fixture, ou se uma fixture apontar para
 * uma rota que não existe mais.
 */
export interface RouteFixture {
  params?: Record<string, string>;
  /** Consulta fixa, ou função lida depois do `setup` (ex.: com o `planHash` do arquivo enviado). */
  query?: Record<string, string> | ((ctx: CoreContext, actor: AuthUser) => Promise<Record<string, string>>);
  /** Corpo fixo, ou função lida depois do `setup` (ex.: com a `version` atual de um registro). */
  body?: unknown | ((ctx: CoreContext) => unknown);
  /** Corpo bruto (ex.: um arquivo CSV), no lugar de `body`. */
  rawBody?: Uint8Array;
  /** Status esperado para o usuário com permissão. */
  expect: number;
  /**
   * Fixa o resultado do perfil restrito a área (padrão: o esperado, `403` ou `404`), quando a
   * resposta certa é outra (ex.: `400` ao criar sem informar uma das áreas do perfil).
   */
  expectAreaRestricted?: number;
  /**
   * Rotas `{ authenticated: true }` cuja permissão é conferida no serviço (ex.: `POST /site/preview`):
   * resultado esperado para o usuário autenticado sem nenhuma permissão (padrão: `expect`).
   */
  expectNoGrants?: number;
  /** Prepara dados antes da chamada (ex.: cria o item a editar); pode devolver params. */
  setup?: (
    ctx: CoreContext,
    actor: AuthUser,
  ) => Promise<Record<string, string> | undefined> | Record<string, string> | undefined;
}

export type RouteFixtures = Record<string, RouteFixture>;

/** Chave da fixture de uma rota registrada. */
export function routeKey(r: Pick<RouteDefinition, "method" | "path">): string {
  return `${r.method} ${r.path}`;
}

/** Senha definida pela fixture antes de chamar `POST /auth/password`. */
const FIXTURE_CURRENT_PASSWORD = "Fixture-Senha-Atual-2026";

const AUTH_ROUTE_FIXTURES = {
  // token CSRF pré-sessão (T051): público, sob as faixas de IP
  "GET /auth/csrf": { expect: 200 },
  // recebe o par pré-sessão pelo automático de `t.request` (helpers/app.ts): chega à senha
  "POST /auth/login": { body: { username: "ninguem", password: "senha-qualquer-123" }, expect: 401 },
  "POST /auth/logout": { expect: 204 },
  "GET /auth/me": { expect: 200 },
  "POST /auth/password": {
    body: { currentPassword: FIXTURE_CURRENT_PASSWORD, newPassword: "Nova-Senha-Fixture-2026" },
    expect: 204,
    // o app de teste usa `fakePasswords` no módulo auth: o hash precisa ser o mesmo
    async setup(ctx, actor) {
      ctx
        .service<AccessService>("access")
        .setPassword(actor.id, await fakePasswords.hash(FIXTURE_CURRENT_PASSWORD), {
          mustChange: actor.mustChangePassword,
        });
      return undefined;
    },
  },
  // login do site público (T105; contracts/api.md "Login no site público"), fora das faixas de IP
  "GET /public/auth/csrf": { expect: 200 },
  // com demanda declarada, o par pré-sessão automático de `t.request` leva à recusa de senha
  "POST /public/auth/login": {
    body: { username: "ninguem", password: "senha-qualquer-123" },
    expect: 401,
    setup(ctx) {
      ctx.service<SessionService>("auth").registerPublicLoginDemand(() => true);
      return undefined;
    },
  },
  "POST /public/auth/logout": { expect: 204 },
  "GET /public/auth/session": { expect: 200 },
  // sem demanda: `404 site_login_disabled` para qualquer sessão `site` (com demanda, a resposta
  // dependeria da troca pendente; coberta em src/modules/auth/public-login.test.ts)
  "POST /public/auth/password": {
    body: { currentPassword: FIXTURE_CURRENT_PASSWORD, newPassword: "Nova-Senha-Fixture-2026" },
    expect: 404,
  },
} satisfies RouteFixtures;

const AUDIT_ROUTE_FIXTURES = {
  "GET /audit": { expect: 200 },
  "GET /audit/facets": { expect: 200 },
  "GET /audit/export.csv": { expect: 200 },
} satisfies RouteFixtures;

/** Versão atual de uma configuração (corpo das fixtures de configurações). */
const versionOf = (ctx: CoreContext, key: "site.name" | "security.params" | "access.ipRanges") =>
  ctx.service<SettingsService>("system").get(key).version;

const SYSTEM_ROUTE_FIXTURES = {
  "GET /public/site": { expect: 200 },
  "GET /public/manifest.webmanifest": { expect: 200 },
  "GET /health": { expect: 200 },
  "GET /settings": { expect: 200 },
  "PATCH /settings/site": {
    body: (ctx: CoreContext) => ({ name: "Nexhub da varredura", version: versionOf(ctx, "site.name") }),
    expect: 200,
  },
  "PATCH /settings/security": {
    body: (ctx: CoreContext) => ({ idleMinutes: 240, version: versionOf(ctx, "security.params") }),
    expect: 200,
  },
  "PUT /settings/ip-ranges": {
    body: (ctx: CoreContext) => ({
      ranges: [{ cidr: "127.0.0.0/8", description: "Local" }],
      version: versionOf(ctx, "access.ipRanges"),
    }),
    expect: 200,
  },
} satisfies RouteFixtures;

/** Rotas do módulo de teste `test.documents` (T034). */
const ownDoc = (ctx: CoreContext, actor: { id: number }) => ({ id: String(insertDocument(ctx, actor.id)) });

const TEST_DOCUMENTS_ROUTE_FIXTURES = {
  "GET /public/test": { expect: 200 },
  "GET /test/whoami": { expect: 200 },
  "GET /test/documents": { expect: 200 },
  "POST /test/documents": { body: { title: "Novo" }, expect: 201 },
  "PATCH /test/documents/:id": { body: { title: "Editado" }, expect: 200, setup: ownDoc },
  "DELETE /test/documents/:id": { expect: 204, setup: ownDoc },
} satisfies RouteFixtures;

const groups: RouteFixtures[] = [
  AUTH_ROUTE_FIXTURES,
  AUDIT_ROUTE_FIXTURES,
  SYSTEM_ROUTE_FIXTURES,
  ACCESS_ROUTE_FIXTURES,
  BACKUP_ROUTE_FIXTURES,
  // fase 002: cada história preenche as suas (T057, T098, T112, T122, T137, T155)
  SITE_ROUTE_FIXTURES,
  DIRECTORY_ROUTE_FIXTURES,
  TEST_DOCUMENTS_ROUTE_FIXTURES,
];

/** Todas as fixtures, por `"MÉTODO /caminho"`; chave repetida entre grupos é erro. */
export const ROUTE_FIXTURES: RouteFixtures = {};
for (const group of groups) {
  for (const [key, fixture] of Object.entries(group)) {
    if (key in ROUTE_FIXTURES) throw new Error(`fixture repetida: ${key}`);
    ROUTE_FIXTURES[key] = fixture;
  }
}
