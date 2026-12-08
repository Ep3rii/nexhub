import { describe, expect, it } from "vitest";
import { type Expected, type Json, okJson, type PhaseCase, runPhaseCases } from "./helpers/audit-cases.ts";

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

/**
 * Seção `directory.*` (FR-035; T122): categorias, departamentos, sistemas, ordem,
 * visibilidade dos campos, exportação em CSV e as recusas por permissão. A importação (um único
 * evento, com as contagens) entra com as rotas dela.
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
