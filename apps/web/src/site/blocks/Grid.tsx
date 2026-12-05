/**
 * Contêiner `Grid` do site público (contracts/blocks.md, "Grid (v1)").
 *
 * O elemento externo é a grade: a folha gerada põe em `.nx-n-<id>` o `grid-template-columns` de
 * `columns.desktop`, o `gap` e, em `@container nx`, as colunas de tablet e de celular. O
 * componente não lê `columns` nem `gap` e não usa variante de largura de tela; só as classes fixas
 * (`[&>*]:min-w-0` evita que um item largo estoure a sua trilha). Com `label` (1 a 80
 * caracteres), vira `<section aria-label>`; sem rótulo, `<div>`.
 */
import type { BlockComponentProps } from "../render/registry.ts";
import { regionLabel } from "./Section.tsx";

export function Grid({ className, props, children }: BlockComponentProps) {
  const classes = `${className} nx-grid grid min-w-0 [&>*]:min-w-0`;
  const label = regionLabel(props.label);
  if (label !== undefined)
    return (
      <section className={classes} aria-label={label}>
        {children}
      </section>
    );
  return <div className={classes}>{children}</div>;
}
