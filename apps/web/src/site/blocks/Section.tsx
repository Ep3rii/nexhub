/**
 * Contêiner `Section` do site público (contracts/blocks.md, "Section (v1)"; FR-007, FR-010b).
 *
 * O elemento externo é a própria grade das colunas: a folha gerada no servidor põe em
 * `.nx-n-<id>` o `grid-template-columns` do `layout`, o `gap` e, em `@container nx`, o
 * empilhamento (`stackOn`) e a ordem das colunas empilhadas (`mobileOrder`, por
 * `.nx-n-<id> > .nx-col:nth-child(n)`). Por isso as colunas (`.nx-col`) são filhas diretas deste
 * elemento, e o componente não lê `layout`, `gap`, `stackOn` nem `mobileOrder`.
 *
 * Aqui ficam só as classes fixas do contêiner (sem nenhuma variante de largura de tela: a
 * responsividade é toda por consulta de contêiner, na folha gerada) e a variante da largura:
 * `"contained"` (largura de leitura, centralizada; também o valor para dado desconhecido) ou
 * `"full"`. Com `label` (texto de 1 a 80 caracteres), vira `<section aria-label>`; sem rótulo,
 * `<div>`.
 */
import type { BlockComponentProps } from "../render/registry.ts";

/** Comprimento máximo do rótulo (contracts/blocks.md); acima disso o rótulo é descartado. */
const LABEL_MAX = 80;

/** Rótulo de região aceito para `aria-label`, ou `undefined` (vazio, só espaços, longo ou não texto). */
export function regionLabel(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > LABEL_MAX) return undefined;
  return value.trim() === "" ? undefined : value;
}

const WIDTH_CLASS = {
  contained: "mx-auto w-full max-w-5xl",
  full: "w-full",
} as const;

export function Section({ className, props, children }: BlockComponentProps) {
  const width = props.width === "full" ? "full" : "contained";
  const classes = `${className} nx-section grid min-w-0 ${WIDTH_CLASS[width]}`;
  const label = regionLabel(props.label);
  if (label !== undefined)
    return (
      <section className={classes} aria-label={label}>
        {children}
      </section>
    );
  return <div className={classes}>{children}</div>;
}
