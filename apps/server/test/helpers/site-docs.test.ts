import { validateDoc, walkDoc } from "@nexhub/shared/site/doc";
import { navDocSchema } from "@nexhub/shared/site/nav";
import { themeDocSchema } from "@nexhub/shared/site/theme";
import { describe, expect, it } from "vitest";
import {
  buildDoc,
  buttonNode,
  emptyPageDoc,
  footerDoc,
  gridNode,
  headerDoc,
  linkBarNode,
  navDoc,
  nodeId,
  pageDoc,
  pageLink,
  sectionDoc,
  sectionNode,
  tableNode,
  templateDoc,
  textNode,
  themeDoc,
} from "./site-docs.ts";

/** A fábrica (T044) precisa entregar documentos que passam na validação de publicação. */
describe("helpers/site-docs", () => {
  it("os documentos padrão de cada escopo passam na validação de publicação", () => {
    const cases = [
      ["page", pageDoc()],
      ["page", templateDoc()],
      ["page", emptyPageDoc()],
      ["header", headerDoc()],
      ["footer", footerDoc()],
      ["section", sectionDoc()],
    ] as const;
    for (const [scope, doc] of cases) {
      expect(validateDoc(doc, { scope, level: "publish" }).ok, scope).toBe(true);
    }
  });

  it("ids de nó são únicos entre documentos e seguem o formato do contrato", () => {
    const ids: string[] = [];
    for (const doc of [pageDoc(), pageDoc(), headerDoc(), footerDoc(), sectionDoc()]) {
      walkDoc(doc, (n) => {
        ids.push(n.id);
      });
    }
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]{8,16}$/);
    expect(nodeId("nav")).toMatch(/^[a-z0-9]{8,16}$/);
  });

  it("monta páginas com outros blocos e calcula `types`", () => {
    const doc = pageDoc([
      sectionNode([[textNode(), buttonNode("Ir", pageLink(1))], [tableNode()]]),
      sectionNode([[gridNode([buttonNode(), linkBarNode()])]]),
    ]);
    expect(Object.keys(doc.types).sort()).toEqual(
      ["Button", "Column", "Grid", "LinkBar", "Section", "Table", "Text"].sort(),
    );
  });

  it("recusa documento inválido em vez de entregá-lo ao teste", () => {
    // seção salva precisa de exatamente uma Section na raiz
    expect(() => buildDoc("section", [textNode()])).toThrow(/site-docs/);
    expect(() => sectionNode([[textNode()]], { layout: "1-1" })).toThrow(/layout incompatível/);
  });

  it("menu e tema são válidos e independentes entre chamadas", () => {
    expect(navDocSchema.safeParse(navDoc()).success).toBe(true);
    expect(navDocSchema.safeParse(navDoc(undefined, 7)).success).toBe(true);
    const a = themeDoc();
    const b = themeDoc();
    expect(themeDocSchema.safeParse(a).success).toBe(true);
    expect(a).not.toBe(b);
  });
});
