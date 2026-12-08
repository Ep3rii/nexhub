import { describe, expect, it } from "vitest";
import {
  type Expected,
  type Json,
  okJson,
  type PhaseCase,
  type PhaseEnv,
  runPhaseCases,
} from "./helpers/audit-cases.ts";

/** Ids dos itens criados pelos casos do diretório (rodam em ordem no mesmo app). */
const directoryCase: Record<string, number> = {};

/** Criar, alterar e excluir um tipo de item do diretório: um evento por operação. */
function directoryAuditCases(
  item: "category" | "department" | "system",
  path: string,
  body: Json,
  patch: Json,
  created: Json,
  updated: Json,
  removed: Json = created,
): { create: PhaseCase; update: PhaseCase; remove: PhaseCase } {
  const expected = (op: string): Expected => ({
    action: `directory.${item}.${op}`,
    outcome: "success",
    username: "chefe",
  });
  return {
    create: {
      expected: expected("create"),
      summary: created,
      async run(env) {
        directoryCase[item] = (await okJson(await env.asAdmin("POST", path, body), 201)).id;
      },
    },
    update: {
      expected: expected("update"),
      summary: updated,
      async run(env) {
        const url = `${path}/${directoryCase[item]}`;
        await okJson(await env.asAdmin("PATCH", url, { ...patch, version: 1 }), 200);
      },
    },
    remove: {
      expected: expected("delete"),
      summary: removed,
      async run(env) {
        await okJson(await env.asAdmin("DELETE", `${path}/${directoryCase[item]}?version=2`), 204);
      },
    },
  };
}

const categoryAudit = directoryAuditCases(
  "category",
  "/directory/categories",
  { kind: "department", name: "Unidades" },
  { name: "Setores" },
  { tipo: "department", nome: "Unidades" },
  { tipo: "department", alteracoes: { nome: { de: "Unidades", para: "Setores" } } },
  { tipo: "department", nome: "Setores" },
);
const departmentAudit = directoryAuditCases(
  "department",
  "/directory/departments",
  { name: "Administração", acronym: "ADM", phone: "4000-1234" },
  { phone: "4000-9999" },
  { sigla: "ADM" },
  { sigla: "ADM", alteracoes: { phone: { de: "4000-1234", para: "4000-9999" } } },
);
const systemAudit = directoryAuditCases(
  "system",
  "/directory/systems",
  { name: "Protocolo", url: "https://protocolo.exemplo.gov.br" },
  { active: false },
  { nome: "Protocolo" },
  { nome: "Protocolo", alteracoes: { active: { de: true, para: false } } },
);

const PHONE_TO_LOGIN = {
  items: [{ entity: "department", field: "phone", visibility: "login", version: 1 }],
};

/** Recusa de rota só do Administrador: a guarda grava `<módulo>.<método>`. */
function visibilityDeniedCase(method: "GET" | "PUT", username: string): PhaseCase {
  return {
    expected: { action: `directory.${method.toLowerCase()}`, outcome: "denied", username },
    async run(env) {
      const session = await env.t.userSession({
        username,
        role: [{ resource: "directory.entries", action: "edit", scope: "all" }],
      });
      const body = method === "PUT" ? { body: PHONE_TO_LOGIN } : {};
      await okJson(await env.t.request(method, "/directory/visibility", { session, ...body }), 403);
    },
  };
}

const IMPORT_FILES = {
  create: "sigla;nome;categoria\nIMP;Importado;Importada\nX;;",
  edit: "sigla;nome\nADM;Outro nome",
} as const;

async function importPlanHash(env: PhaseEnv, content: string): Promise<string> {
  const res = await env.t.request("POST", "/directory/import/preview", {
    session: env.admin,
    query: { kind: "departments" },
    rawBody: new TextEncoder().encode(content),
  });
  return (await okJson(res, 200)).planHash;
}

/** Recusa pelo plano: a ação gravada é a que faltou, e não a `view` da rota (regra 10 do contrato do CSV). */
function importDeniedCase(route: "preview" | "commit", missing: keyof typeof IMPORT_FILES): PhaseCase {
  const username = `importa-${route}-${missing}`;
  const granted = (["view", "create", "edit"] as const).filter((action) => action !== missing);
  return {
    expected: { action: `directory.entries.${missing}`, outcome: "denied", username },
    async run(env) {
      const content = IMPORT_FILES[missing];
      const session = await env.t.userSession({
        username,
        role: granted.map((action) => ({ resource: "directory.entries", action, scope: "all" })),
      });
      const planHash = await importPlanHash(env, content);
      const res = await env.t.request("POST", `/directory/import/${route}`, {
        session,
        query: { kind: "departments", planHash },
        rawBody: new TextEncoder().encode(content),
      });
      await okJson(res, 403);
    },
  };
}

const importCase: PhaseCase = {
  expected: { action: "directory.import", outcome: "success", username: "chefe" },
  summary: { tipo: "departments", criados: 1, atualizados: 0, recusados: 1, categoriasCriadas: 1 },
  async run(env) {
    const planHash = await importPlanHash(env, IMPORT_FILES.create);
    const res = await env.t.request("POST", "/directory/import/commit", {
      session: env.admin,
      query: { kind: "departments", planHash },
      rawBody: new TextEncoder().encode(IMPORT_FILES.create),
    });
    await okJson(res, 200);
  },
};

/**
 * Seção `directory.*` (FR-035; T122): categorias, departamentos, sistemas, ordem,
 * visibilidade dos campos, exportação e importação em CSV (um único evento, com as contagens) e as
 * recusas por permissão.
 */
const DIRECTORY_AUDIT_CASES: PhaseCase[] = [
  categoryAudit.create,
  categoryAudit.update,
  departmentAudit.create,
  departmentAudit.update,
  systemAudit.create,
  systemAudit.update,
  {
    expected: { action: "directory.reorder", outcome: "success", username: "chefe" },
    summary: { colecao: "categories", quantidade: 1 },
    async run(env) {
      const body = { scope: { kind: "department" }, ids: [directoryCase.category] };
      await okJson(await env.asAdmin("PUT", "/directory/categories/order", body), 204);
    },
  },
  {
    expected: { action: "directory.export", outcome: "success", username: "chefe" },
    summary: { tipo: "departments", linhas: 1 },
    async run(env) {
      const res = await env.asAdmin("GET", "/directory/export.csv?kind=departments");
      expect(res.status).toBe(200);
    },
  },
  importDeniedCase("preview", "create"),
  importDeniedCase("commit", "create"),
  importDeniedCase("preview", "edit"),
  importDeniedCase("commit", "edit"),
  importCase,
  {
    expected: { action: "directory.entries.delete", outcome: "denied", username: "leitora" },
    async run(env) {
      const session = await env.t.userSession({
        username: "leitora",
        role: [{ resource: "directory.entries", action: "view", scope: "all" }],
      });
      const path = `/directory/departments/${directoryCase.department}`;
      await okJson(await env.t.request("DELETE", path, { session, query: { version: "2" } }), 403);
    },
  },
  {
    expected: { action: "directory.visibility.update", outcome: "success", username: "chefe" },
    summary: { alterados: [{ entidade: "department", campo: "phone", de: "public", para: "login" }] },
    async run(env) {
      await okJson(await env.asAdmin("PUT", "/directory/visibility", PHONE_TO_LOGIN), 200);
    },
  },
  visibilityDeniedCase("GET", "curiosa"),
  visibilityDeniedCase("PUT", "editora"),
  systemAudit.remove,
  departmentAudit.remove,
  categoryAudit.remove,
];

describe("cobertura da auditoria do diretório (FR-035, SC-008)", () => {
  it("directory.*: cada ação aparece uma vez, com usuário, ação e resultado corretos", async () => {
    await runPhaseCases("directory.", DIRECTORY_AUDIT_CASES);
  });
});
