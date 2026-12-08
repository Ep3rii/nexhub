import type { DirectoryCsvKind } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { parseCsv } from "../../core/http/csv.ts";
import { createDirectoryService } from "./service.ts";

/** Exportação do diretório em CSV (FR-027a; contracts/csv-diretorio.md, "Exportação"). */

const DEPARTMENTS_HEADER =
  "sigla;nome;sigla_superior;categoria;telefone;ramal;email;local;horario;responsavel;ordem;ativo";
const SYSTEMS_HEADER = "nome;endereco;categoria;descricao;sigla_departamento;tipo;ordem;ativo";
const SYSTEM_URL = "https://sistema.exemplo.gov.br";

async function setup(now?: Date) {
  const t = await createTestApp(now ? { now } : {});
  const admin = await t.userSession({ username: "chefe", role: "admin" });
  const directory = createDirectoryService(t.ctx);
  const actor = { user: admin.user };

  const requestExport = (query: Record<string, string>): Promise<Response> =>
    t.request("GET", "/directory/export.csv", { session: admin, query });

  async function exportText(kind: DirectoryCsvKind): Promise<string> {
    const res = await requestExport({ kind });
    expect(res.status).toBe(200);
    // `text()` descartaria o BOM
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await res.arrayBuffer());
  }

  return {
    t,
    admin,
    directory,
    actor,
    requestExport,
    exportText,
    exportedRows: async (kind: DirectoryCsvKind): Promise<string[][]> =>
      parseCsv(await exportText(kind))
        .slice(1)
        .map(({ fields }) => fields),
    exportEvents: () =>
      t.db
        .get()
        .prepare(
          `SELECT user_id, ip, resource, item_id, outcome, summary FROM audit_events
           WHERE action = 'directory.export' ORDER BY id`,
        )
        .all()
        .map((event) => ({ ...event, summary: JSON.parse(String(event.summary)) as unknown })),
  };
}

describe("GET /directory/export.csv: conteúdo", () => {
  it("departamentos: todas as colunas na ordem do contrato, com acentos e sem a área", async () => {
    const { t, directory, actor, exportText } = await setup();
    const category = directory.createCategory(actor, { kind: "department", name: "Áreas-meio" });
    const parent = directory.createDepartment(actor, { name: "Direção", acronym: "DIR", active: false });
    directory.createDepartment(actor, {
      name: "Administração",
      acronym: "ADM",
      parentId: parent.id,
      categoryId: category.id,
      areaId: t.createArea("Área que não sai no CSV"),
      phone: "(61) 3333-0000",
      extension: "1234",
      email: "adm@exemplo.org",
      location: "Bloco A, sala 1",
      hours: "8h às 18h",
      manager: "João Conceição",
      position: 10,
    });

    expect(await exportText("departments")).toBe(
      [
        `﻿${DEPARTMENTS_HEADER}`,
        "ADM;Administração;DIR;Áreas-meio;(61) 3333-0000;1234;adm@exemplo.org;Bloco A, sala 1;8h às 18h;João Conceição;10;sim",
        "DIR;Direção;;;;;;;;;0;não",
        "",
      ].join("\r\n"),
    );
  });

  it("sistemas: todas as colunas na ordem do contrato, internos e externos", async () => {
    const { directory, actor, exportText } = await setup();
    const category = directory.createCategory(actor, { kind: "system", name: "Atendimento" });
    const department = directory.createDepartment(actor, {
      name: "Administração",
      acronym: "ADM",
      active: false,
    });
    directory.createSystem(actor, {
      name: "Protocolo",
      url: "https://protocolo.exemplo.org",
      categoryId: category.id,
      description: "Abertura e consulta de processos",
      departmentId: department.id,
      internal: true,
      position: 10,
    });
    directory.createSystem(actor, { name: "Portal", url: SYSTEM_URL, internal: false, active: false });

    expect(await exportText("systems")).toBe(
      [
        `﻿${SYSTEMS_HEADER}`,
        "Protocolo;https://protocolo.exemplo.org;Atendimento;Abertura e consulta de processos;ADM;interno;10;sim",
        `Portal;${SYSTEM_URL};;;;externo;0;não`,
        "",
      ].join("\r\n"),
    );
  });

  it.each(["departments", "systems"] as const)(
    "%s: ordena por categoria, ordem e nome, com os sem categoria no fim",
    async (kind) => {
      const { directory, actor, exportedRows } = await setup();
      const categoryKind = kind === "departments" ? "department" : "system";
      const first = directory.createCategory(actor, { kind: categoryKind, name: "Zeladoria" }).id;
      const second = directory.createCategory(actor, { kind: categoryKind, name: "Atendimento" }).id;
      const items = [
        { name: "Avulso", categoryId: null, position: 0 },
        { name: "Segunda categoria", categoryId: second, position: 0 },
        { name: "Abre por último", categoryId: first, position: 2 },
        { name: "Beta", categoryId: first, position: 1 },
        { name: "Água", categoryId: first, position: 1, active: false },
      ];
      for (const [index, item] of items.entries()) {
        if (kind === "departments") directory.createDepartment(actor, { ...item, acronym: `D${index}` });
        else directory.createSystem(actor, { ...item, url: SYSTEM_URL });
      }

      const nameColumn = kind === "departments" ? 1 : 0;
      expect((await exportedRows(kind)).map((fields) => fields[nameColumn])).toEqual([
        "Água",
        "Beta",
        "Abre por último",
        "Segunda categoria",
        "Avulso",
      ]);
    },
  );

  it("põe entre aspas o campo com separador ou aspas, e o leitor devolve o valor original", async () => {
    const { directory, actor, exportText, exportedRows } = await setup();
    const description = 'Consulta; abertura e "arquivo"';
    directory.createSystem(actor, { name: "Protocolo", url: SYSTEM_URL, description });

    expect(await exportText("systems")).toContain(';"Consulta; abertura e ""arquivo""";');
    expect((await exportedRows("systems"))[0]?.[3]).toBe(description);
  });

  it("departamentos: protege toda célula que começaria uma fórmula, inclusive os vínculos", async () => {
    const { directory, actor, exportedRows } = await setup();
    const category = directory.createCategory(actor, { kind: "department", name: "=Categoria" });
    const parent = directory.createDepartment(actor, { name: "Direção", acronym: "-DIR" });
    directory.createDepartment(actor, {
      name: "=1+1",
      acronym: "-ADM",
      parentId: parent.id,
      categoryId: category.id,
      phone: "+55 61 3333-0000",
      extension: "-1234",
      email: "+adm@exemplo.org",
      location: "@Bloco",
      hours: "-8h",
      manager: "@SOMA(A1)",
    });

    const protectedCells =
      "'-ADM;'=1+1;'-DIR;'=Categoria;'+55 61 3333-0000;'-1234;'+adm@exemplo.org;'@Bloco;'-8h;'@SOMA(A1);0;sim";
    expect((await exportedRows("departments"))[0]).toEqual(protectedCells.split(";"));
  });

  it("sistemas: protege toda célula que começaria uma fórmula, inclusive os vínculos", async () => {
    const { directory, actor, exportedRows } = await setup();
    const category = directory.createCategory(actor, { kind: "system", name: "@Categoria" });
    const department = directory.createDepartment(actor, { name: "Administração", acronym: "-ADM" });
    directory.createSystem(actor, {
      name: "=1+1",
      url: SYSTEM_URL,
      categoryId: category.id,
      description: "+Descrição",
      departmentId: department.id,
    });

    const protectedCells = `'=1+1;${SYSTEM_URL};'@Categoria;'+Descrição;'-ADM;interno;0;sim`;
    expect((await exportedRows("systems"))[0]).toEqual(protectedCells.split(";"));
  });

  it.each([
    ["departments", DEPARTMENTS_HEADER],
    ["systems", SYSTEMS_HEADER],
  ] as const)("%s sem itens: só o cabeçalho", async (kind, header) => {
    const { exportText, requestExport } = await setup();
    expect(await exportText(kind)).toBe(`﻿${header}\r\n`);
    expect((await requestExport({ kind })).headers.get("x-total-rows")).toBe("0");
  });
});

describe("GET /directory/export.csv: resposta e auditoria", () => {
  it.each([
    ["departments", "departamentos", "2"],
    ["systems", "sistemas", "1"],
  ] as const)("%s: cabeçalhos com a data do relógio injetado", async (kind, fileKind, totalRows) => {
    const { directory, actor, requestExport } = await setup(new Date("2027-03-09T23:30:00Z"));
    directory.createDepartment(actor, { name: "Administração", acronym: "ADM" });
    directory.createDepartment(actor, { name: "Direção", acronym: "DIR", active: false });
    directory.createSystem(actor, { name: "Protocolo", url: SYSTEM_URL });

    const { headers } = await requestExport({ kind });
    expect(headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(headers.get("content-disposition")).toBe(
      `attachment; filename="diretorio-${fileKind}-2027-03-09.csv"`,
    );
    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("x-total-rows")).toBe(totalRows);
  });

  it("grava um evento por exportação, com o tipo e a quantidade de linhas", async () => {
    const { admin, directory, actor, requestExport, exportEvents } = await setup();
    directory.createDepartment(actor, { name: "Administração", acronym: "ADM" });
    await requestExport({ kind: "departments" });
    await requestExport({ kind: "systems" });

    const common = {
      user_id: admin.user.id,
      ip: "127.0.0.1",
      resource: "directory.entries",
      item_id: null,
      outcome: "success",
    };
    expect(exportEvents()).toEqual([
      { ...common, summary: { tipo: "departments", linhas: 1 } },
      { ...common, summary: { tipo: "systems", linhas: 0 } },
    ]);
  });

  it.each([{}, { kind: "department" }])(
    "recusa o tipo ausente ou inválido, sem evento: %j",
    async (query) => {
      const { requestExport, exportEvents } = await setup();
      const res = await requestExport(query as Record<string, string>);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "validation" } });
      expect(exportEvents()).toEqual([]);
    },
  );
});
