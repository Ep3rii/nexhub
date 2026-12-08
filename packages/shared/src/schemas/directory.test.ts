import { describe, expect, it } from "vitest";
import { departmentCreateSchema, departmentPatchSchema, systemCreateSchema } from "./directory.ts";
import { directoryVisibilityUpdateSchema } from "./directory-visibility.ts";

// T126: esquemas do diretório, usados pelo formulário, pelo CSV e pelo `PUT /directory/visibility`.

describe("campos do diretório", () => {
  it("célula vazia limpa o campo opcional; coluna ausente não aparece (csv-diretorio.md, regra 3)", () => {
    expect(departmentPatchSchema.parse({ email: " ", hours: "", version: 1 })).toEqual({
      email: null,
      hours: null,
      version: 1,
    });
  });

  it("limpa espaços nas pontas e grava em NFC", () => {
    const decomposed = "Saúde".normalize("NFD");
    expect(departmentCreateSchema.parse({ name: ` ${decomposed} `, acronym: decomposed })).toEqual({
      name: "Saúde",
      acronym: "Saúde",
    });
  });

  it("recusa controles, separadores de linha e marcas de direção em qualquer texto", () => {
    for (const char of ["\n", "\t", "\u0000", "\u0085", "\u2028", "\u202e", "\u2066"]) {
      const text = `a${char}b`;
      const ok = { name: "N", acronym: "N", url: "https://exemplo.gov.br" };
      const code = char.charCodeAt(0).toString(16);
      for (const field of ["name", "location", "hours", "manager"]) {
        const { url: _, ...department } = { ...ok, [field]: text };
        expect(departmentCreateSchema.safeParse(department).success, `${field} ${code}`).toBe(false);
      }
      const system = { name: "N", url: ok.url, description: text };
      expect(systemCreateSchema.safeParse(system).success, `description ${code}`).toBe(false);
    }
  });
});

describe("directoryVisibilityUpdateSchema", () => {
  const ok = (item: object) =>
    directoryVisibilityUpdateSchema.safeParse({ items: [{ visibility: "login", version: 1, ...item }] })
      .success;

  it("aceita só os pares da lista fechada e as três visibilidades", () => {
    expect(ok({ entity: "department", field: "manager" })).toBe(true);
    expect(ok({ entity: "system", field: "url" })).toBe(true);
    expect(ok({ entity: "system", field: "manager" })).toBe(false);
    expect(ok({ entity: "department", field: "name" })).toBe(false);
    expect(ok({ entity: "category", field: "category" })).toBe(false);
    expect(ok({ entity: "system", field: "url", visibility: "todos" })).toBe(false);
  });
});
