import { buttonNode } from "./button.ts";
import { columnNode } from "./column.ts";
import { type AnyNodeDef, type DocScope, displayScope, type NodeDef } from "./define.ts";
import { directoryNode } from "./directory.ts";
import { footerContactsNode } from "./footer-contacts.ts";
import { gridNode } from "./grid.ts";
import { imageNode } from "./image.ts";
import { linkBarNode } from "./link-bar.ts";
import { sectionNode } from "./section.ts";
import { siteLogoNode } from "./site-logo.ts";
import { tableNode } from "./table.ts";
import { textNode } from "./text.ts";

export * from "./define.ts";

/**
 * Registro fechado dos tipos de nó (contracts/blocks.md, "Onde cada tipo é permitido" e
 * "Registrar blocos de fases futuras"; FR-011, FR-014). Um tipo novo entra aqui com esquema,
 * versão, lugares permitidos, `textBearing` e obrigatórios ao publicar; o validador, as operações
 * de árvore, o contraste e o gerador não mudam. Só servidor e editor (Zod).
 */

/** Apaga o tipo das props para guardar definições diferentes no mesmo registro. */
const erase = <P>(def: NodeDef<P>) => def as unknown as AnyNodeDef;

export const nodeRegistry = Object.freeze({
  Section: erase(sectionNode),
  Column: erase(columnNode),
  Grid: erase(gridNode),
  Text: erase(textNode),
  Image: erase(imageNode),
  Button: erase(buttonNode),
  Table: erase(tableNode),
  LinkBar: erase(linkBarNode),
  SiteLogo: erase(siteLogoNode),
  FooterContacts: erase(footerContactsNode),
  Directory: erase(directoryNode),
});

export type NodeType = keyof typeof nodeRegistry;
export const NODE_TYPES: readonly NodeType[] = Object.freeze(Object.keys(nodeRegistry) as NodeType[]);

export function isNodeType(type: unknown): type is NodeType {
  return typeof type === "string" && Object.hasOwn(nodeRegistry, type);
}

export function nodeDef(type: unknown): AnyNodeDef | undefined {
  return isNodeType(type) ? nodeRegistry[type] : undefined;
}

/** Versão atual de cada tipo (`Doc.types`). */
export function currentTypeVersions(): Record<NodeType, number> {
  return Object.fromEntries(NODE_TYPES.map((t) => [t, nodeRegistry[t].version])) as Record<NodeType, number>;
}

/** Onde o nó está: raiz do documento ou dentro de um contêiner. */
export type ParentKind = "root" | "Section" | "Column" | "Grid";

/**
 * Regra de lugar (contracts/blocks.md, "Onde cada tipo é permitido"): `null` se o tipo pode ficar
 * nesse pai e escopo; senão, a mensagem pt-BR. Usada pelo validador, pelas operações de árvore e
 * pelo `accept` das zonas de soltura do editor. A profundidade e os limites ficam no validador.
 */
export function placementError(type: NodeType, parent: ParentKind, scope: DocScope): string | null {
  const def = nodeRegistry[type];
  const shown = displayScope(scope);
  if (type === "Column") return parent === "Section" ? null : "A coluna só pode ficar dentro de uma seção.";
  if (parent === "Section") return "Uma seção só aceita colunas como filhas diretas.";
  if (!def.scopes[shown]) {
    const where = shown === "header" ? "no cabeçalho" : shown === "footer" ? "no rodapé" : "numa página";
    return `O bloco ${def.label} não é permitido ${where}.`;
  }
  if (parent === "root" && !def.root) return `O bloco ${def.label} não pode ficar na raiz.`;
  if ((parent === "Column" || parent === "Grid") && !def.nested)
    return `O bloco ${def.label} não pode ficar dentro de ${parent === "Grid" ? "uma grade" : "uma coluna"}.`;
  return null;
}

/** `allowedIn` do registro: o tipo pode ficar nesse pai e escopo. */
export function allowedIn(type: NodeType, parent: ParentKind, scope: DocScope): boolean {
  return placementError(type, parent, scope) === null;
}
