import type { z } from "zod";
import type { Link } from "../link-check.ts";
import type { ColorToken } from "../style/tokens.ts";

/**
 * Contrato de um tipo de nó (contracts/blocks.md, "Registrar blocos de fases futuras"; FR-014).
 * Fica fora de `index.ts` para os arquivos de cada tipo não importarem o registro (ciclo).
 */

/** Escopo do documento. `section` (seção salva) é exibido e validado como corpo de página. */
export type DocScope = "page" | "header" | "footer" | "section";
/** Escopo de exibição (classe `nx-s-<escopo>` e gerador de CSS). */
export type DisplayScope = "page" | "header" | "footer";

export function displayScope(scope: DocScope): DisplayScope {
  return scope === "section" ? "page" : scope;
}

/** Problema de um campo do nó (`field` relativo ao nó, ex.: `props.alt`). */
export type NodeFieldIssue = { field: string; message: string };

export interface NodeDef<P> {
  type: string;
  /** Rótulo pt-BR (painel, mensagens e anúncios). */
  label: string;
  /** Versão do formato do tipo (FR-013); entra em `Doc.types`. */
  version: number;
  /** Contêiner e de que espécie; `false` = folha. */
  container: false | "section" | "column" | "grid";
  /** Esquema das props no nível do rascunho (`.strict()`); obrigatórios vazios são aceitos. */
  props: z.ZodType<P>;
  /** Escopos de documento em que o tipo pode aparecer (em qualquer nível). */
  scopes: Record<DisplayScope, boolean>;
  /** Pode ficar na raiz do documento. */
  root: boolean;
  /** Pode ficar dentro de `Column` ou `Grid`. */
  nested: boolean;
  /** O nó exibe texto visível (verificado pelo contraste, D2). */
  textBearing(props: P): boolean;
  /** Campos obrigatórios ao publicar que estão vazios (aviso `incomplete` no rascunho). */
  incomplete(props: P): NodeFieldIssue[];
  /** Fundo próprio do componente (ex.: `Button`), que também define a cor do texto. */
  defaultBackground?(props: P): ColorToken | null;
  /** Ids de imagens (`site_images`) usadas pelas props. */
  imageIds?(props: P): number[];
  /** Links das props (para avisos de link quebrado e referências). */
  links?(props: P): Link[];
  /** Valores iniciais ao inserir pela paleta. */
  defaultProps(): P;
  /** Props de exemplo com todos os textos opcionais preenchidos (testes do registro). */
  exampleProps(): P;
}

export type AnyNodeDef = NodeDef<Record<string, unknown>>;

export function defineNode<P>(def: NodeDef<P>): NodeDef<P> {
  return def;
}
