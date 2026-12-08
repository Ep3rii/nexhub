import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { csvBytes, errorOf, setupDirectoryImport } from "../../../test/helpers/directory-import.ts";
import { createDirectoryService } from "./service.ts";

/** Confirmação da importação: `planHash`, transação e auditoria (regras 6, 8, 9 e 11). */

const DEPARTMENTS_300 = join(import.meta.dirname, "../../../test/fixtures/csv/departamentos-300.csv");
const PLAN_CHANGED = {
  status: 409,
  code: "conflict",
  reason: "plan_changed",
  message: "O arquivo ou o diretório mudou depois da pré-visualização. Pré-visualize de novo.",
};
/** Com `setupMixedPlan`: A muda, B é novo, C fica sem mudança e Z está fora do arquivo. */
const MIXED_FILE = "sigla;nome;categoria\nA;A novo;Nova\nB;B;\nC;C;";

async function setupMixedPlan() {
  const setup = await setupDirectoryImport();
  const areaId = setup.t.createArea("Comunicação");
  for (const acronym of ["A", "C", "Z"]) {
    setup.directory.createDepartment(setup.actor, { acronym, name: acronym, areaId });
  }
  const changePhone = (acronym: string, phone: string): void => {
    const current = setup.department(acronym);
    if (!current) throw new Error(`departamento ${acronym} não existe`);
    setup.directory.updateDepartment(setup.actor, current.id, { phone, version: current.version });
  };
  return { ...setup, areaId, changePhone };
}

describe("importação: confirmação", () => {
  it("departamentos-300.csv: 297 criados e 3 recusados por e-mail; reimportar não muda nada", async () => {
    const { preview, importCsv, t } = await setupDirectoryImport();
    const content = new Uint8Array(readFileSync(DEPARTMENTS_300));
    const plan = await preview("departments", content);
    expect(plan.totals).toEqual({ rows: 300, create: 297, update: 0, unchanged: 0, rejected: 3 });
    expect(plan.categoriesToCreate).toEqual(["Direção", "Áreas-meio", "Áreas-fim"]);
    expect(plan.rejected).toEqual([
      { line: 58, key: "D057", reasons: ["E-mail inválido"] },
      { line: 149, key: "D148", reasons: ["E-mail inválido"] },
      { line: 291, key: "D290", reasons: ["E-mail inválido"] },
    ]);
    const result = { created: 297, updated: 0, rejected: 3, categoriesCreated: 3 };
    expect(await importCsv("departments", content)).toEqual(result);
    const raised = t.db.get().prepare("SELECT id FROM directory_departments WHERE version <> 1").all();
    expect(raised).toEqual([]);
    expect((await preview("departments", content)).totals).toMatchObject({ unchanged: 297, rejected: 3 });
  });

  it("grava só o que muda: nada é apagado, e a área e os itens sem mudança ficam como estavam", async () => {
    const { importCsv, department, areaId, directoryEvents } = await setupMixedPlan();
    const unchanged = department("C");
    const outside = department("Z");
    const eventsBefore = directoryEvents().length;
    const result = { created: 1, updated: 1, rejected: 0, categoriesCreated: 1 };
    expect(await importCsv("departments", MIXED_FILE)).toEqual(result);
    expect(department("A")).toMatchObject({ name: "A novo", areaId, version: 2 });
    expect(department("B")).toMatchObject({ areaId: null, version: 1 });
    expect(department("C")).toEqual(unchanged);
    expect(department("Z")).toEqual(outside);

    const events = directoryEvents().slice(eventsBefore);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "directory.import",
      outcome: "success",
      username: "chefe",
      ip: "127.0.0.1",
      item_id: null,
    });
    expect(JSON.parse(String(events[0]?.summary))).toEqual({
      tipo: "departments",
      criados: 1,
      atualizados: 1,
      recusados: 0,
      categoriasCriadas: 1,
    });
  });

  it("plano sem nada a gravar: um evento com as contagens, e nenhum item muda", async () => {
    const { importCsv, department, directoryEvents } = await setupMixedPlan();
    const before = department("C");
    const eventsBefore = directoryEvents().length;
    const result = { created: 0, updated: 0, rejected: 1, categoriesCreated: 0 };
    expect(await importCsv("departments", "sigla;nome;categoria\nC;C;\nD;;Nova")).toEqual(result);
    expect(department("C")).toEqual(before);
    const newActions = directoryEvents()
      .slice(eventsBefore)
      .map(({ action }) => action);
    expect(newActions).toEqual(["directory.import"]);
  });

  it("2.000 linhas contra 5.000 departamentos: planeja e grava rápido", async () => {
    const { t, importCsv } = await setupDirectoryImport();
    t.db.get().exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 4999)
      INSERT INTO directory_departments (acronym, name, created_at, updated_at)
      SELECT 'D' || i, 'Setor', '2026-12-01', '2026-12-01' FROM n`);
    const rows = Array.from(
      { length: 2000 },
      (_, index) => `D${index + 4000};Setor novo;D${index};C${index}`,
    );
    const content = ["sigla;nome;sigla_superior;categoria", ...rows].join("\n");
    const startedAt = performance.now();
    const result = { created: 1000, updated: 1000, rejected: 0, categoriesCreated: 2000 };
    expect(await importCsv("departments", content)).toEqual(result);
    expect(performance.now() - startedAt).toBeLessThan(5000);
  });

  it("a pré-visualização não grava nada", async () => {
    const { preview, databaseSnapshot } = await setupMixedPlan();
    const before = databaseSnapshot();
    await preview("departments", MIXED_FILE);
    expect(databaseSnapshot()).toEqual(before);
  });

  // a atualização vem depois da categoria e do departamento novos; o evento, depois de tudo
  it.each(["UPDATE ON directory_departments", "INSERT ON audit_events"])(
    "falha no meio da gravação (%s): nada muda",
    async (operation) => {
      const { t, preview, requestCommit, databaseSnapshot } = await setupMixedPlan();
      const { planHash } = await preview("departments", MIXED_FILE);
      const before = databaseSnapshot();
      t.db
        .get()
        .exec(`CREATE TRIGGER fail_import AFTER ${operation} BEGIN SELECT RAISE(ABORT, 'falha'); END`);
      expect((await requestCommit("departments", MIXED_FILE, planHash)).status).toBe(500);
      expect(databaseSnapshot()).toEqual(before);
      t.db.get().exec("DROP TRIGGER fail_import");
      expect((await requestCommit("departments", MIXED_FILE, planHash)).status).toBe(200);
    },
  );
});

describe("importação: plano alterado", () => {
  it("o hash é o mesmo para o mesmo arquivo e estado", async () => {
    const { preview } = await setupMixedPlan();
    const first = await preview("departments", MIXED_FILE);
    expect(await preview("departments", MIXED_FILE)).toEqual(first);
  });

  it.each([
    ["outro valor", MIXED_FILE.replace("B;B", "B;Outro")],
    ["outra linha recusada", `${MIXED_FILE}\nD;;`],
    ["uma coluna a mais", "sigla;nome;categoria;ramal\nA;A novo;Nova;\nB;B;;\nC;C;;"],
  ])("arquivo com %s: 409 e nada muda", async (_name, changedFile) => {
    const { preview, requestCommit, databaseSnapshot } = await setupMixedPlan();
    const { planHash } = await preview("departments", MIXED_FILE);
    const before = databaseSnapshot();
    const res = await requestCommit("departments", changedFile, planHash);
    expect(await errorOf(res)).toMatchObject(PLAN_CHANGED);
    expect(databaseSnapshot()).toEqual(before);
  });

  it("outra pessoa alterou um campo fora do arquivo num item a atualizar: 409", async () => {
    const { changePhone, preview, requestCommit } = await setupMixedPlan();
    const { planHash } = await preview("departments", MIXED_FILE);
    changePhone("A", "123");
    const res = await requestCommit("departments", MIXED_FILE, planHash);
    expect(await errorOf(res)).toMatchObject(PLAN_CHANGED);
  });

  it("item apagado e criado de novo com o mesmo id e a mesma versão, mas outros valores: 409", async () => {
    const { directory, actor, department, preview, requestCommit } = await setupDirectoryImport();
    const { id } = directory.createDepartment(actor, { acronym: "A", name: "A" });
    const content = "sigla;nome;telefone\nA;A novo;";
    const { planHash } = await preview("departments", content);
    directory.deleteDepartment(actor, id, 1);
    expect(directory.createDepartment(actor, { acronym: "A", name: "A", phone: "123" }).id).toBe(id);
    const res = await requestCommit("departments", content, planHash);
    expect(await errorOf(res)).toMatchObject(PLAN_CHANGED);
    expect(department("A")?.phone).toBe("123");
  });

  it("a sigla do superior passou para outro departamento: 409", async () => {
    const { directory, actor, preview, requestCommit } = await setupDirectoryImport();
    const { id } = directory.createDepartment(actor, { acronym: "SUP", name: "Antigo" });
    const content = "sigla;nome;sigla_superior\nA;A;SUP";
    const { planHash } = await preview("departments", content);
    directory.updateDepartment(actor, id, { acronym: "OUTRO", version: 1 });
    directory.createDepartment(actor, { acronym: "SUP", name: "Novo" });
    const res = await requestCommit("departments", content, planHash);
    expect(await errorOf(res)).toMatchObject(PLAN_CHANGED);
  });

  it("outra pessoa criou a categoria nova: 409", async () => {
    const { directory, actor, preview, requestCommit } = await setupMixedPlan();
    const { planHash } = await preview("departments", MIXED_FILE);
    directory.createCategory(actor, { kind: "department", name: "Nova" });
    const res = await requestCommit("departments", MIXED_FILE, planHash);
    expect(await errorOf(res)).toMatchObject(PLAN_CHANGED);
  });

  it("outra pessoa alterou um item que não vai ser gravado: a confirmação segue", async () => {
    const { changePhone, preview, requestCommit } = await setupMixedPlan();
    const { planHash } = await preview("departments", MIXED_FILE);
    changePhone("C", "123");
    changePhone("Z", "123");
    expect((await requestCommit("departments", MIXED_FILE, planHash)).status).toBe(200);
  });

  it("mudança durante a conferência da permissão: o plano é refeito dentro da transação", async () => {
    const { t, admin, changePhone, preview, databaseSnapshot } = await setupMixedPlan();
    const { planHash } = await preview("departments", MIXED_FILE);
    let afterChange: unknown;
    const { db, clock, audit, service, authz } = t.ctx;
    const racingCheck = async (): Promise<void> => {
      if (afterChange) return;
      changePhone("A", "123");
      afterChange = databaseSnapshot();
    };
    const racing = createDirectoryService({
      db,
      clock,
      audit,
      service: service.bind(t.ctx),
      authz: { ...authz, check: racingCheck },
    });
    const commit = racing.commitImport({ session: admin }, "departments", csvBytes(MIXED_FILE), planHash);
    await expect(commit).rejects.toMatchObject({ reason: "plan_changed" });
    expect(databaseSnapshot()).toEqual(afterChange);
  });

  it.each<Record<string, string>>([{}, { planHash: "abc" }])(
    "planHash ausente ou inválido: 400 (%j)",
    async (query) => {
      const { t, admin } = await setupDirectoryImport();
      const res = await t.request("POST", "/directory/import/commit", {
        session: admin,
        query: { kind: "departments", ...query },
        rawBody: csvBytes(MIXED_FILE),
      });
      expect(await errorOf(res)).toMatchObject({ status: 400, code: "validation" });
    },
  );
});
