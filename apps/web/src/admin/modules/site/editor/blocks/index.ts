import type { NodeType } from "@nexhub/shared/site/nodes/index";
import { buttonBlock } from "./button.tsx";
import { columnBlock } from "./column.tsx";
import type { EditorBlockDef } from "./define.ts";
import { directoryBlock } from "./directory.tsx";
import { footerContactsBlock } from "./footer-contacts.tsx";
import { gridBlock } from "./grid.tsx";
import { imageBlock } from "./image.tsx";
import { linkBarBlock } from "./link-bar.tsx";
import { sectionBlock } from "./section.tsx";
import { siteLogoBlock } from "./site-logo.tsx";
import { tableBlock } from "./table.tsx";
import { textBlock } from "./text.tsx";

export * from "./define.ts";
export { SECTION_LAYOUT_LABELS } from "./section.tsx";

/**
 * Registro fechado `type → definição do editor` (`editorBlocks`; T088; contracts/blocks.md,
 * "Registrar blocos de fases futuras"; FR-014). O conjunto de tipos é o mesmo do `nodeRegistry`
 * (shared) e do `siteBlocks` (site público), conferido por `apps/web/test/blocks-registry.test.ts`.
 * A ordem é a da paleta.
 */
export const editorBlocks: Readonly<Record<NodeType, EditorBlockDef>> = Object.freeze({
  Section: sectionBlock,
  Column: columnBlock,
  Grid: gridBlock,
  Text: textBlock,
  Image: imageBlock,
  Button: buttonBlock,
  Table: tableBlock,
  LinkBar: linkBarBlock,
  SiteLogo: siteLogoBlock,
  FooterContacts: footerContactsBlock,
  Directory: directoryBlock,
});

/** Definição do editor para um tipo, ou `undefined` se o tipo não é conhecido. */
export function editorBlockFor(type: unknown): EditorBlockDef | undefined {
  return typeof type === "string" && Object.hasOwn(editorBlocks, type)
    ? editorBlocks[type as NodeType]
    : undefined;
}

/** Tipos que a paleta oferece, na ordem do registro (sem `Column`). */
export function insertableBlocks(): EditorBlockDef[] {
  return Object.values(editorBlocks).filter((b) => b.insertable);
}
