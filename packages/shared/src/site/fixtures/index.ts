import type { NodeType } from "../nodes/index.ts";
import button from "./button.v1.json" with { type: "json" };
import column from "./column.v1.json" with { type: "json" };
import directory from "./directory.v1.json" with { type: "json" };
import footerContacts from "./footer-contacts.v1.json" with { type: "json" };
import grid from "./grid.v1.json" with { type: "json" };
import image from "./image.v1.json" with { type: "json" };
import linkBar from "./link-bar.v1.json" with { type: "json" };
import section from "./section.v1.json" with { type: "json" };
import siteLogo from "./site-logo.v1.json" with { type: "json" };
import table from "./table.v1.json" with { type: "json" };
import text from "./text.v1.json" with { type: "json" };

/**
 * Documentos reais da versão 1 de cada tipo de nó (contracts/blocks.md, "Versões de formato e
 * migrações"; FR-013), como ficam gravados no banco. Base dos testes de migração do `shared`
 * (migrations.test.ts) e do servidor (block-migrations.test.ts). Quando um tipo ganhar a versão 2,
 * o documento v1 dele continua aqui, e a migração é testada contra ele.
 * Só testes: o JSON entra como `unknown`, como chega do banco.
 */
export const V1_FIXTURES: Readonly<Record<NodeType, unknown>> = Object.freeze({
  Section: section,
  Column: column,
  Grid: grid,
  Text: text,
  Image: image,
  Button: button,
  Table: table,
  LinkBar: linkBar,
  SiteLogo: siteLogo,
  FooterContacts: footerContacts,
  Directory: directory,
});
