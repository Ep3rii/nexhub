import { describe, expect, it } from "vitest";
import { setupDirectoryImport } from "../../../test/helpers/directory-import.ts";

/** Vínculos da importação: superior, departamento do sistema e categoria (regra 5 e "Colunas"). */

const file = (...rows: string[]): string => ["sigla;nome;sigla_superior", ...rows].join("\n");
const cycleReason = (path: string): string => `Departamento superior forma um ciclo (${path})`;

describe("importação: departamento superior", () => {
  it("aceita um existente ou outra linha, em qualquer ordem, e grava os novos na versão 1", async () => {
    const { directory, actor, importCsv, department } = await setupDirectoryImport();
    directory.createDepartment(actor, { acronym: "ÓRGÃO", name: "Órgão" });
    await importCsv("departments", file("C;Neto;b", "B;Filho;A", "A;Pai;órgão"));
    expect(department("C")).toMatchObject({ parent: { acronym: "B" }, version: 1 });
    expect(department("B")).toMatchObject({ parent: { acronym: "A" }, version: 1 });
    expect(department("A")).toMatchObject({ parent: { acronym: "ÓRGÃO" }, version: 1 });
  });

  it("um existente passa a ter como superior um departamento novo, ou nenhum", async () => {
    const { directory, actor, importCsv, department } = await setupDirectoryImport();
    const parent = directory.createDepartment(actor, { acronym: "A", name: "A" });
    directory.createDepartment(actor, { acronym: "B", name: "B", parentId: parent.id });
    directory.createDepartment(actor, { acronym: "C", name: "C", parentId: parent.id });
    await importCsv("departments", file("B;B;NOVO", "C;C;", "NOVO;Novo;"));
    expect(department("B")).toMatchObject({ parent: { acronym: "NOVO" }, version: 2 });
    expect(department("C")).toMatchObject({ parent: null, version: 2 });
  });

  it("recusa o desconhecido e, em cadeia, quem aponta para uma linha recusada", async () => {
    const { rejectedReasons } = await setupDirectoryImport();
    expect(await rejectedReasons("departments", file("C;C;B", "B;B;A", "A;A;XYZ", "D;D;"))).toEqual({
      2: ["Departamento superior B está na linha 3, que foi recusada"],
      3: ["Departamento superior A está na linha 4, que foi recusada"],
      4: ["Departamento superior XYZ não encontrado"],
    });
  });

  it("recusa a dependente mesmo quando o superior recusado existe no banco", async () => {
    const { directory, actor, rejectedReasons } = await setupDirectoryImport();
    directory.createDepartment(actor, { acronym: "A", name: "A" });
    expect(await rejectedReasons("departments", file("A;;", "B;B;A"))).toEqual({
      2: ["Campo obrigatório vazio: nome"],
      3: ["Departamento superior A está na linha 2, que foi recusada"],
    });
  });

  it("ciclo entre linhas: recusa as envolvidas e as que dependem delas", async () => {
    const { rejectedReasons } = await setupDirectoryImport();
    expect(await rejectedReasons("departments", file("A;A;B", "B;B;A", "C;C;C", "D;D;A", "E;E;"))).toEqual({
      2: [cycleReason("A → B → A")],
      3: [cycleReason("B → A → B")],
      4: [cycleReason("C → C")],
      5: ["Departamento superior A está na linha 2, que foi recusada"],
    });
  });

  it("ciclo que passa por departamentos fora do arquivo", async () => {
    const { directory, actor, rejectedReasons } = await setupDirectoryImport();
    const top = directory.createDepartment(actor, { acronym: "TOPO", name: "Topo" });
    const middle = directory.createDepartment(actor, { acronym: "MEIO", name: "Meio", parentId: top.id });
    directory.createDepartment(actor, { acronym: "BASE", name: "Base", parentId: middle.id });
    expect(await rejectedReasons("departments", file("TOPO;Topo;BASE"))).toEqual({
      2: [cycleReason("TOPO → BASE → MEIO → TOPO")],
    });
  });

  it("inverter a hierarquia é aceito: só o estado final conta", async () => {
    const { directory, actor, importCsv, department } = await setupDirectoryImport();
    const parent = directory.createDepartment(actor, { acronym: "A", name: "A" });
    directory.createDepartment(actor, { acronym: "B", name: "B", parentId: parent.id });
    expect(await importCsv("departments", file("A;A;B", "B;B;"))).toMatchObject({ updated: 2, rejected: 0 });
    expect(department("A")?.parent?.acronym).toBe("B");
  });

  it("a linha recusada mantém o superior atual, e o ciclo que sobra também é recusado", async () => {
    const { directory, actor, rejectedReasons } = await setupDirectoryImport();
    const b = directory.createDepartment(actor, { acronym: "B", name: "B" });
    const a = directory.createDepartment(actor, { acronym: "A", name: "A", parentId: b.id });
    directory.createDepartment(actor, { acronym: "C", name: "C", parentId: a.id });
    // se A ficasse sem superior, B → C → A seria válido; com a linha de A recusada, fecha o ciclo
    expect(await rejectedReasons("departments", file("A;;", "B;B;C"))).toEqual({
      2: ["Campo obrigatório vazio: nome"],
      3: [cycleReason("B → C → A → B")],
    });
  });

  it("recusar um ciclo devolve o superior atual, e o ciclo que isso fecha também é recusado", async () => {
    const { directory, actor, rejectedReasons } = await setupDirectoryImport();
    const b = directory.createDepartment(actor, { acronym: "B", name: "B" });
    const a = directory.createDepartment(actor, { acronym: "A", name: "A", parentId: b.id });
    directory.createDepartment(actor, { acronym: "D", name: "D", parentId: a.id });
    expect(await rejectedReasons("departments", file("A;A;C", "C;C;A", "B;B;D"))).toEqual({
      2: [cycleReason("A → C → A")],
      3: [cycleReason("C → A → C")],
      4: [cycleReason("B → D → A → B")],
    });
  });

  it("planeja rápido uma cadeia de 2.000 linhas, e o motivo do ciclo não cresce com ela", async () => {
    const { preview, rejectedReasons } = await setupDirectoryImport();
    const chain = Array.from({ length: 1999 }, (_, index) => `D${index};Setor;D${index + 1}`);
    const startedAt = performance.now();
    const cycle = await rejectedReasons("departments", file(...chain, "D1999;Setor;D0"));
    expect(Object.keys(cycle)).toHaveLength(2000);
    expect(cycle[2]?.[0]?.length).toBeLessThan(200);
    const unknownTop = await preview("departments", file(...chain, "D1999;Setor;XYZ"));
    expect(unknownTop.totals.rejected).toBe(2000);
    expect((await preview("departments", file(...chain, "D1999;Setor;"))).totals.create).toBe(2000);
    expect(performance.now() - startedAt).toBeLessThan(5000);
  });
});

describe("importação: departamento do sistema", () => {
  it("só aceita um departamento existente", async () => {
    const { directory, actor, preview, importCsv, system } = await setupDirectoryImport();
    directory.createDepartment(actor, { acronym: "AÇÃO", name: "A" });
    const rows = "A;https://a.org;ação\nB;https://b.org;XYZ\nC;https://c.org;";
    const content = `nome;endereco;sigla_departamento\n${rows}`;
    expect((await preview("systems", content)).rejected).toEqual([
      { line: 3, key: "B", reasons: ["Departamento XYZ não encontrado"] },
    ]);
    await importCsv("systems", content);
    expect(system("A")?.department?.acronym).toBe("AÇÃO");
    expect(system("C")?.department).toBeNull();
  });
});

describe("importação: categorias", () => {
  it("cria uma vez, no fim da ordem do tipo, só as usadas por linhas aceitas", async () => {
    const { directory, actor, preview, importCsv, department } = await setupDirectoryImport();
    directory.createCategory(actor, { kind: "department", name: "Órgãos" });
    directory.createCategory(actor, { kind: "system", name: "Zeladoria" });
    const rows = ["A;A;Recusada", "A;A;Recusada", "B;B;ÁREAS", "C;C;áreas", "D;D;órgãos", "E;E;Zeladoria"];
    const content = ["sigla;nome;categoria", ...rows, "F;F;"].join("\n");
    expect((await preview("departments", content)).categoriesToCreate).toEqual(["ÁREAS", "Zeladoria"]);
    expect(await importCsv("departments", content)).toMatchObject({ created: 5, categoriesCreated: 2 });

    const categories = directory.listCategories("department").items;
    expect(categories.map(({ name, position, itemCount }) => [name, position, itemCount])).toEqual([
      ["Órgãos", 0, 1],
      ["ÁREAS", 1, 2],
      ["Zeladoria", 2, 1],
    ]);
    expect(directory.listCategories("system").items).toHaveLength(1);
    expect(department("F")?.category).toBeNull();
  });

  it("categoria com outra grafia não é mudança", async () => {
    const { directory, actor, preview } = await setupDirectoryImport();
    const category = directory.createCategory(actor, { kind: "department", name: "Órgãos" });
    directory.createDepartment(actor, { acronym: "A", name: "A", categoryId: category.id });
    const plan = await preview("departments", "sigla;nome;categoria\nA;A;ÓRGÃOS");
    expect(plan).toMatchObject({ totals: { unchanged: 1 }, categoriesToCreate: [] });
  });
});
