import { describe, expect, it } from "vitest";
import { normalizeSearch, searchDirectory } from "./directory-search.ts";

// Busca do bloco Diretório (FR-028, FR-030); o tempo é medido em apps/server/test/directory-search.test.ts.

const items = {
  departments: [
    { id: 1, name: "Administração", acronym: "ADM", extension: "2101", phone: "(61) 3333-4444" },
    { id: 2, name: "Protocolo Geral", hours: "8h às 18h", parent: { id: 1, name: "Administração" } },
  ],
  systems: [
    { id: 1, name: "Folha de Ponto", url: "https://ponto.exemplo.gov.br", description: "Frequência" },
    { id: 2, name: "SEI", department: { id: 1, name: "Administração", acronym: "ADM" } },
  ],
};

const found = (term: string) => {
  const r = searchDirectory(items, term);
  return [...r.departments, ...r.systems].map((i) => i.name);
};

describe("searchDirectory", () => {
  it("normaliza acentos (compostos ou não), maiúsculas e espaços", () => {
    expect(normalizeSearch("  ADMINISTRAÇÃO   Geral ")).toBe("administracao geral");
    expect(normalizeSearch("Frequência".normalize("NFD"))).toBe("frequencia");
  });

  it("termo vazio devolve tudo, na ordem recebida", () => {
    expect(found("  ")).toEqual(["Administração", "Protocolo Geral", "Folha de Ponto", "SEI"]);
  });

  it("acha por nome, sigla, ramal, telefone e nome de sistema", () => {
    expect(found("protocolo")).toEqual(["Protocolo Geral"]);
    expect(found("administracao")).toEqual(["Administração"]);
    expect(found("adm")).toEqual(["Administração"]);
    expect(found("2101")).toEqual(["Administração"]);
    expect(found("3333-4444")).toEqual(["Administração"]);
    expect(found("6133334444")).toEqual(["Administração"]);
    expect(found("sei")).toEqual(["SEI"]);
    expect(found("frequencia")).toEqual(["Folha de Ponto"]);
  });

  it("horário, URL e nomes vinculados não entram; sem resultado, listas vazias", () => {
    expect(found("18h")).toEqual([]);
    expect(found("exemplo.gov")).toEqual([]);
    expect(found("( )")).toEqual([]);
    expect(searchDirectory(items, "inexistente")).toEqual({ departments: [], systems: [] });
  });
});
