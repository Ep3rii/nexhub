/**
 * Bloco `Button` do site público (contracts/blocks.md, "Button (v1)" e "Link"; FR-009, FR-047).
 *
 * É um link com cara de botão. O `href` é recomposto por `linkTarget` (nunca vem pronto dos
 * dados). Regras:
 * - destino `unavailable` (página não publicada ou restrita para quem vê) → o botão não aparece;
 * - rótulo vazio → não aparece;
 * - link ausente ou que não monta com segurança (rascunho no editor, dado adulterado) → o rótulo
 *   aparece com a mesma aparência, mas sem `<a>` nem `href`;
 * - link externo → nova aba, `rel="noopener noreferrer"` e o aviso para leitores de tela.
 *
 * A classe `nx-n-<id>` fica no próprio botão: o fundo e a cor do `style` (folha gerada, mais
 * específica que as classes fixas) trocam as cores padrão da variante, e o contraste é conferido
 * contra esse fundo (contracts/blocks.md, "Contraste"). As cores padrão são as do tema:
 * `--nx-c-<variante>` com o texto `--nx-on-<variante>`.
 */

import { linkTarget, NEW_TAB_NOTICE } from "../render/Link.tsx";
import type { BlockComponentProps } from "../render/registry.ts";
import { textOf } from "./Image.tsx";

const BASE =
  "nx-button inline-flex min-h-11 w-fit max-w-full items-center justify-center rounded-[var(--nx-radius-md)] px-5 py-2 text-center font-semibold break-words no-underline";

const LINK_STATES =
  "hover:underline hover:underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--nx-c-text)]";

const VARIANT_CLASS = {
  primary: "bg-[var(--nx-c-primary)] text-[var(--nx-on-primary)]",
  secondary: "bg-[var(--nx-c-secondary)] text-[var(--nx-on-secondary)]",
} as const;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function Button({ className, props }: BlockComponentProps) {
  const label = textOf(props.label, 80);
  if (label === null) return null;
  if (isObject(props.link) && props.link.kind === "unavailable") return null;

  const variant = props.variant === "secondary" ? "secondary" : "primary";
  const classes = `${className} ${BASE} ${VARIANT_CLASS[variant]}`;
  const target = linkTarget(props.link);

  if (target === null) return <span className={classes}>{label}</span>;
  if (target.external) {
    return (
      <a href={target.href} className={`${classes} ${LINK_STATES}`} target="_blank" rel="noopener noreferrer">
        {label}
        <span className="sr-only"> {NEW_TAB_NOTICE}</span>
      </a>
    );
  }
  return (
    <a href={target.href} className={`${classes} ${LINK_STATES}`}>
      {label}
    </a>
  );
}
