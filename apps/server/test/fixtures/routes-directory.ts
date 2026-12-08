import type { AuthUser, CoreContext, SessionInfo } from "../../src/core/modules/types.ts";
import { createDirectoryService } from "../../src/modules/directory/service.ts";
import type { RouteFixtures } from "./routes.ts";

/**
 * Fixtures das rotas do módulo `directory` para a varredura de autorização (T044, T122;
 * research.md, "Fixtures"; quickstart, cenário 8): categorias, departamentos, sistemas, ordem,
 * opções de área, visibilidade dos campos e CSV. A matriz da regra 10 de contracts/csv-diretorio.md
 * (permissões da importação conforme o plano) está em `test/directory-import-permissions.test.ts`.
 */

/** Siglas e nomes únicos: cada chamada da varredura cria o próprio item (`version` 1). */
let seq = 0;
const next = (prefix: string) => `${prefix}-${++seq}`;

const category = (ctx: CoreContext, user: AuthUser) => ({
  id: String(
    createDirectoryService(ctx).createCategory({ user }, { kind: "department", name: next("Categoria") }).id,
  ),
});
const department = (ctx: CoreContext, user: AuthUser) => ({
  id: String(
    createDirectoryService(ctx).createDepartment({ user }, { name: "Varredura", acronym: next("V") }).id,
  ),
});
const system = (ctx: CoreContext, user: AuthUser) => ({
  id: String(
    createDirectoryService(ctx).createSystem(
      { user },
      { name: next("Sistema"), url: "https://sistema.exemplo.gov.br" },
    ).id,
  ),
});

/** Só uma linha recusada: o plano não exige mais que o `view` da rota e não depende do banco. */
const REJECTED_ROW_CSV = new TextEncoder().encode("sigla;nome\n;Sem sigla");

async function rejectedRowCommitQuery(ctx: CoreContext, user: AuthUser): Promise<Record<string, string>> {
  const session: SessionInfo = { sessionId: "varredura", csrfToken: "", channel: "panel", user };
  const directory = createDirectoryService(ctx);
  const { planHash } = await directory.previewImport({ session }, "departments", REJECTED_ROW_CSV);
  return { kind: "departments", planHash };
}

export const DIRECTORY_ROUTE_FIXTURES = {
  "GET /directory/categories": { query: { kind: "department" }, expect: 200 },
  "POST /directory/categories": {
    body: () => ({ kind: "system", name: next("Categoria nova") }),
    expect: 201,
  },
  "PATCH /directory/categories/:id": {
    body: () => ({ name: next("Categoria alterada"), version: 1 }),
    expect: 200,
    setup: category,
  },
  "DELETE /directory/categories/:id": { query: { version: "1" }, expect: 204, setup: category },

  "GET /directory/departments": { expect: 200 },
  "POST /directory/departments": {
    body: () => ({ name: "Departamento novo", acronym: next("N") }),
    expect: 201,
  },
  "GET /directory/departments/:id": { expect: 200, setup: department },
  "PATCH /directory/departments/:id": {
    body: { active: false, version: 1 },
    expect: 200,
    setup: department,
  },
  "DELETE /directory/departments/:id": { query: { version: "1" }, expect: 204, setup: department },

  "GET /directory/systems": { expect: 200 },
  "POST /directory/systems": {
    body: () => ({ name: next("Sistema novo"), url: "https://novo.exemplo.gov.br" }),
    expect: 201,
  },
  "GET /directory/systems/:id": { expect: 200, setup: system },
  "PATCH /directory/systems/:id": { body: { active: false, version: 1 }, expect: 200, setup: system },
  "DELETE /directory/systems/:id": { query: { version: "1" }, expect: 204, setup: system },

  "PUT /directory/:collection/order": {
    params: { collection: "categories" },
    body: (ctx: CoreContext) => ({
      scope: { kind: "department" },
      ids: createDirectoryService(ctx)
        .listCategories("department")
        .items.map((c) => c.id)
        .reverse(),
    }),
    expect: 204,
    setup(ctx, actor) {
      category(ctx, actor);
      return undefined;
    },
  },
  "GET /directory/area-options": { expect: 200 },

  "GET /directory/sample.csv": { query: { kind: "departments" }, expect: 200 },
  "GET /directory/export.csv": { query: { kind: "departments" }, expect: 200 },
  "POST /directory/import/preview": {
    query: { kind: "departments" },
    rawBody: REJECTED_ROW_CSV,
    expect: 200,
  },
  "POST /directory/import/commit": { query: rejectedRowCommitQuery, rawBody: REJECTED_ROW_CSV, expect: 200 },

  "GET /directory/visibility": { expect: 200 },
  "PUT /directory/visibility": {
    // a varredura usa a mesma linha em várias chamadas: a `version` é a gravada
    body: (ctx: CoreContext) => ({
      items: createDirectoryService(ctx)
        .visibilitySettings()
        .system.filter(({ field }) => field === "url")
        .map(({ field, version }) => ({ entity: "system", field, visibility: "login", version })),
    }),
    expect: 200,
  },

  "GET /public/directory": { query: { kinds: "department,system" }, expect: 200 },
} satisfies RouteFixtures;
