/**
 * Registro fechado `type → componente` do site público (`siteBlocks`; research R4;
 * contracts/blocks.md, "Regras de exibição" e "Registrar blocos de fases futuras"; FR-014).
 *
 * É a lista que o `renderDoc` percorre: um tipo fora dela é ignorado. O conjunto de tipos é o
 * mesmo do `nodeRegistry` (shared) e do `editorBlocks` (painel), conferido por
 * `apps/web/test/blocks-registry.test.ts`. Pasta neutra: nada aqui importa o painel, o
 * `@dnd-kit`, o ProseMirror, o Zod nem os esquemas do `shared` (bundle.test.ts).
 *
 * Contrato de um componente de bloco (`BlockComponentProps`):
 * - `id`: id do nó, já conferido (`^[a-z0-9]{8,16}$`);
 * - `className`: `nx-n-<id>`, a ser posto no elemento externo do bloco, junto das classes fixas
 *   do próprio componente (nenhuma classe vem dos dados);
 * - `props`: objeto simples vindo da rede, **não confiável**: cada campo é conferido pelo bloco
 *   (checagens baratas: tipo, conjunto fechado, `src` no padrão de `/media/site/`, link por
 *   `SiteLink`/`linkTarget`). O bloco pode devolver `null` (ex.: `Button` com destino
 *   indisponível, `Image` sem imagem resolvida);
 * - `children`: só nos contêineres. `Section` recebe as colunas já renderizadas (na ordem do
 *   documento); `Column` e `Grid` recebem a lista de filhos já montada pelo `renderSlot`;
 * - `ctx`: contexto de exibição (nome do site, ganchos do editor).
 */
import type { ComponentType, ReactNode } from "react";
import { Button } from "../blocks/Button.tsx";
import { Column } from "../blocks/Column.tsx";
import { Directory } from "../blocks/Directory.tsx";
import { FooterContacts } from "../blocks/FooterContacts.tsx";
import { Grid } from "../blocks/Grid.tsx";
import { Image } from "../blocks/Image.tsx";
import { LinkBar } from "../blocks/LinkBar.tsx";
import { Section } from "../blocks/Section.tsx";
import { SiteLogo } from "../blocks/SiteLogo.tsx";
import { Table } from "../blocks/Table.tsx";
import { Text } from "../blocks/Text.tsx";

/** Nó como o renderizador o entrega aos ganchos: forma mínima já conferida. */
export interface RenderedNode {
  id: string;
  type: string;
  props: Record<string, unknown>;
  /** Presente (e lista) só em contêineres. */
  children?: unknown[];
  /** Repassados sem conferência (a aparência vem só da folha gerada). */
  style?: unknown;
  responsive?: unknown;
}

/** Contexto de exibição do `renderDoc`. */
export interface RenderContext {
  /** Nome do site (de `/public/site`), usado pelo `SiteLogo` (FR-026). */
  siteName: string;
  /** Envolve cada nó exibido (o editor põe a moldura de seleção). Padrão: a identidade. */
  wrapNode?: (node: RenderedNode, rendered: ReactNode) => ReactNode;
  /**
   * Monta a lista de filhos de um contêiner (`Column`, `Grid`) ou da raiz (`parentId = null`);
   * o editor põe as zonas de soltura. Padrão: a própria lista.
   */
  renderSlot?: (parentId: string | null, rendered: ReactNode[]) => ReactNode;
  /**
   * Só no painel (canvas e pré-visualização), para blocos que buscam dados ou têm controles:
   * `editing` desliga os controles do bloco; `anonymous` busca os dados como visitante sem login.
   */
  panel?: { editing: boolean; anonymous: boolean };
}

/** Props recebidas por todo componente de bloco (ver o contrato no topo do arquivo). */
export interface BlockComponentProps {
  id: string;
  className: string;
  props: Record<string, unknown>;
  children?: ReactNode;
  ctx: RenderContext;
}

/** Espécie de contêiner: define de onde vêm os filhos (`Section` → colunas; os outros → slot). */
export type ContainerKind = false | "section" | "column" | "grid";

export interface SiteBlockEntry {
  component: ComponentType<BlockComponentProps>;
  container: ContainerKind;
}

function closedRegistry(entries: Record<string, SiteBlockEntry>): Readonly<Record<string, SiteBlockEntry>> {
  // Sem protótipo: `__proto__`, `constructor` e `toString` nunca casam um tipo.
  const registry: Record<string, SiteBlockEntry> = Object.create(null);
  for (const [type, entry] of Object.entries(entries)) registry[type] = Object.freeze({ ...entry });
  return Object.freeze(registry);
}

/** Registro fechado dos blocos do site (v1). O `Directory` baixa a lista dele sob demanda. */
export const siteBlocks: Readonly<Record<string, SiteBlockEntry>> = closedRegistry({
  Section: { component: Section, container: "section" },
  Column: { component: Column, container: "column" },
  Grid: { component: Grid, container: "grid" },
  Text: { component: Text, container: false },
  Image: { component: Image, container: false },
  Button: { component: Button, container: false },
  Table: { component: Table, container: false },
  LinkBar: { component: LinkBar, container: false },
  SiteLogo: { component: SiteLogo, container: false },
  FooterContacts: { component: FooterContacts, container: false },
  Directory: { component: Directory, container: false },
});

/** Entrada do registro para um tipo vindo dos dados, ou `null` se o tipo não é conhecido. */
export function blockFor(type: unknown): SiteBlockEntry | null {
  if (typeof type !== "string" || !Object.hasOwn(siteBlocks, type)) return null;
  return siteBlocks[type] ?? null;
}
