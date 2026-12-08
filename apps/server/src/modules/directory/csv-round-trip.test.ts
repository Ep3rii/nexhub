import type { DirectoryCsvKind } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { type DirectoryImportSetup, setupDirectoryImport } from "../../../test/helpers/directory-import.ts";

/** Ida e volta: o arquivo exportado é importado sem mudança (contracts/csv-diretorio.md, "Exportação"). */

async function exportBytes({ t, admin }: DirectoryImportSetup, kind: DirectoryCsvKind): Promise<Uint8Array> {
  const res = await t.request("GET", "/directory/export.csv", { session: admin, query: { kind } });
  expect(res.status).toBe(200);
  return new Uint8Array(await res.arrayBuffer());
}

const TRICKY_TEXTS = ["'=x", "''+x", "'''@x", "=x", "-x", "@x", "'x", "'", "''", "x'=", 'a;"b"', "' =x"];

describe("exportar e importar de volta", () => {
  it("departamentos: tudo sem mudança, inclusive apóstrofos, fórmulas e telefone com +", async () => {
    const setup = await setupDirectoryImport();
    const { directory, actor, preview } = setup;
    const parent = directory.createDepartment(actor, { acronym: "-DIR", name: "'=Direção", active: false });
    for (const [index, text] of TRICKY_TEXTS.entries()) {
      const category = directory.createCategory(actor, { kind: "department", name: text });
      directory.createDepartment(actor, {
        acronym: `D${index}`,
        name: text,
        parentId: parent.id,
        categoryId: category.id,
        phone: "+55 61 3333-0000",
        extension: "-12",
        email: "+adm@exemplo.org",
        location: text,
        hours: text,
        manager: text,
        position: index,
      });
    }
    const plan = await preview("departments", await exportBytes(setup, "departments"));
    const rows = TRICKY_TEXTS.length + 1;
    expect(plan.totals).toEqual({ rows, create: 0, update: 0, unchanged: rows, rejected: 0 });
    expect(plan.categoriesToCreate).toEqual([]);
  });

  it("sistemas: tudo sem mudança, inclusive endereço fora de NFC", async () => {
    const setup = await setupDirectoryImport();
    const { directory, actor, preview } = setup;
    const department = directory.createDepartment(actor, { acronym: "-ADM", name: "A" });
    for (const text of TRICKY_TEXTS) {
      directory.createSystem(actor, {
        name: text,
        url: "https://exemplo.org/á",
        description: text,
        departmentId: department.id,
        internal: false,
      });
    }
    const plan = await preview("systems", await exportBytes(setup, "systems"));
    const rows = TRICKY_TEXTS.length;
    expect(plan.totals).toEqual({ rows, create: 0, update: 0, unchanged: rows, rejected: 0 });
  });

  it("valor gravado fora de NFC não vira mudança", async () => {
    const setup = await setupDirectoryImport();
    setup.directory.createDepartment(setup.actor, { acronym: "A", name: "A", location: "x" });
    setup.t.db.get().prepare("UPDATE directory_departments SET location = ?").run("Área");
    const plan = await setup.preview("departments", await exportBytes(setup, "departments"));
    expect(plan.totals).toMatchObject({ unchanged: 1, update: 0 });
  });

  it("os textos protegidos voltam iguais num diretório vazio", async () => {
    const source = await setupDirectoryImport();
    for (const text of TRICKY_TEXTS) {
      source.directory.createSystem(source.actor, { name: text, url: "https://exemplo.org" });
    }
    const target = await setupDirectoryImport();
    await target.importCsv("systems", await exportBytes(source, "systems"));
    for (const text of TRICKY_TEXTS) expect(target.system(text), text).toBeDefined();
  });
});
