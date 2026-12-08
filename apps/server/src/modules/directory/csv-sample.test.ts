import { describe, expect, it } from "vitest";
import { setupDirectoryImport } from "../../../test/helpers/directory-import.ts";

/** Planilha de exemplo (contracts/csv-diretorio.md, "Planilha de exemplo para download"). */

const DEPARTMENTS_HEADER =
  "sigla;nome;sigla_superior;categoria;telefone;ramal;email;local;horario;responsavel;ordem;ativo";
const DEPARTMENTS_ROW =
  "ADM;Administração;;Áreas-meio;(61) 3333-0000;1234;adm@exemplo.org;Bloco A, sala 1;8h às 18h;;10;sim";
const SYSTEMS_HEADER = "nome;endereco;categoria;descricao;sigla_departamento;tipo;ordem;ativo";
const SYSTEMS_ROW =
  "Protocolo;https://protocolo.exemplo.org;Atendimento;Abertura e consulta de processos;ADM;interno;10;sim";

describe("GET /directory/sample.csv", () => {
  it.each([
    ["departments", "exemplo-departamentos.csv", DEPARTMENTS_HEADER, DEPARTMENTS_ROW],
    ["systems", "exemplo-sistemas.csv", SYSTEMS_HEADER, SYSTEMS_ROW],
  ] as const)("%s: BOM, cabeçalho completo e uma linha, sem evento", async (kind, fileName, header, row) => {
    const { t, admin, directoryEvents } = await setupDirectoryImport();
    const res = await t.request("GET", "/directory/sample.csv", { session: admin, query: { kind } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="${fileName}"`);
    // `text()` descartaria o BOM
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer());
    expect(text).toBe(`﻿${header}\r\n${row}\r\n`);
    expect(directoryEvents()).toEqual([]);
  });

  it("as duas são aceitas pela importação, na ordem departamentos e sistemas", async () => {
    const { t, admin, importCsv } = await setupDirectoryImport();
    for (const kind of ["departments", "systems"] as const) {
      const res = await t.request("GET", "/directory/sample.csv", { session: admin, query: { kind } });
      const result = { created: 1, updated: 0, rejected: 0, categoriesCreated: 1 };
      expect(await importCsv(kind, new Uint8Array(await res.arrayBuffer()))).toEqual(result);
    }
  });
});
