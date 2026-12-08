/**
 * Coerência dos três registros de tipos (T059; contracts/blocks.md, "Registrar blocos de fases
 * futuras" e "Contraste"; FR-014; plan.md, Constitution Check pós-design, item 3).
 *
 * - `nodeRegistry` (shared), `siteBlocks` (site público) e `editorBlocks` (painel) têm o mesmo
 *   conjunto de tipos, com a mesma espécie de contêiner e o mesmo rótulo.
 * - Cada tipo é renderizado pelo componente público com as props de exemplo preenchidas (todos os
 *   textos opcionais com conteúdo, imagens e links resolvidos como o servidor entrega). Se o
 *   resultado tem texto visível e `textBearing` devolve `false`, o teste falha: um bloco novo com
 *   texto não escapa da verificação de contraste.
 */
import { NODE_TYPES, type NodeType, nodeRegistry } from "@nexhub/shared/site/nodes/index";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { editorBlocks } from "../src/admin/modules/site/editor/blocks/index.ts";
import type { FieldDef } from "../src/admin/modules/site/editor/fields/types.ts";
import { siteBlocks } from "../src/site/render/registry.ts";

const sorted = (keys: readonly string[]) => [...keys].sort();
const SRC = `/media/site/${"b".repeat(64)}.png`;

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Props como chegam ao site (contracts/blocks.md, "Documento resolvido"): `imageId` ganha
 * `image: { id, src, width, height }` e o link de página ganha `slug`.
 */
function resolve(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(resolve);
  if (!isObject(value)) return value;
  const out: Obj = {};
  for (const [k, v] of Object.entries(value)) out[k] = resolve(v);
  if (typeof value.imageId === "number") out.image = { id: value.imageId, src: SRC, width: 640, height: 480 };
  if (value.kind === "page" && typeof value.pageId === "number") out.slug = `pagina-${value.pageId}`;
  return out;
}

/** Texto que alguém enxerga: sem `.sr-only`, sem `aria-hidden` e sem `hidden`. */
function visibleText(type: NodeType, props: Obj): string {
  const entry = siteBlocks[type];
  if (!entry) throw new Error(`sem componente público para ${type}`);
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    createElement(entry.component, {
      id: "abcd1234",
      className: "nx-n-abcd1234",
      props: resolve(props) as Obj,
      ctx: { siteName: "Portal Interno" },
    }),
  );
  for (const el of host.querySelectorAll('.sr-only, [aria-hidden="true"], [hidden]')) el.remove();
  return (host.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Variações de props de cada tipo: exemplo (textos preenchidos) e valores iniciais. */
function variants(type: NodeType): Array<[string, Obj]> {
  const def = nodeRegistry[type];
  return [
    ["exemplo", def.exampleProps()],
    ["valores iniciais", def.defaultProps()],
  ];
}

describe("registros de tipos", () => {
  it("nodeRegistry, siteBlocks e editorBlocks têm o mesmo conjunto de tipos", () => {
    const nodes = sorted(NODE_TYPES);
    expect(sorted(Object.keys(siteBlocks))).toEqual(nodes);
    expect(sorted(Object.keys(editorBlocks))).toEqual(nodes);
  });

  it.each(NODE_TYPES)("%s: mesma espécie de contêiner e mesmo rótulo nos três registros", (type) => {
    const node = nodeRegistry[type];
    expect(siteBlocks[type]?.container).toBe(node.container);
    expect(editorBlocks[type].type).toBe(type);
    expect(editorBlocks[type].label).toBe(node.label);
  });

  it.each(NODE_TYPES)("%s: valores iniciais do editor e props de exemplo passam no esquema", (type) => {
    const node = nodeRegistry[type];
    expect(node.props.safeParse(editorBlocks[type].initialProps()).success).toBe(true);
    expect(node.props.safeParse(node.exampleProps()).success).toBe(true);
  });

  it.each(NODE_TYPES)("%s: os campos do editor editam props que existem no tipo", (type) => {
    const example = nodeRegistry[type].exampleProps();
    const keys = (fields: readonly FieldDef[]) => fields.map((f) => f.key);
    for (const key of keys(editorBlocks[type].fields))
      expect(Object.hasOwn(example, key), `${type}.${key}`).toBe(true);
  });

  it("só a Coluna fica fora da paleta", () => {
    const hidden = NODE_TYPES.filter((t) => !editorBlocks[t].insertable);
    expect(hidden).toEqual(["Column"]);
  });
});

describe("textBearing cobre todo texto visível (contraste)", () => {
  it.each(NODE_TYPES)("%s", (type) => {
    const def = nodeRegistry[type];
    for (const [name, props] of variants(type)) {
      const text = visibleText(type, props);
      if (text !== "")
        expect(
          def.textBearing(props),
          `${type} (${name}) exibe "${text}" mas textBearing devolve false`,
        ).toBe(true);
    }
  });

  it.each(NODE_TYPES.filter((t) => nodeRegistry[t].textBearing(nodeRegistry[t].exampleProps())))(
    "%s: com as props de exemplo, o componente exibe o texto que textBearing anuncia",
    (type) => {
      // confere que a montagem acima de fato renderiza o bloco (senão o teste passaria vazio)
      expect(visibleText(type, nodeRegistry[type].exampleProps())).not.toBe("");
    },
  );
});
