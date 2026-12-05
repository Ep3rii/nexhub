/**
 * Bloco `Text` do site público (contracts/blocks.md, "Text (v1)" e "Texto formatado"; FR-008).
 *
 * O conteúdo (`TextDoc`) é exibido pelo `RichText`, que confere cada bloco e trecho e só produz
 * `p`, `h2`–`h4`, `ul`/`ol`/`li`, `strong`, `em`, `a` e `br`. Aqui ficam só as classes fixas do
 * espaçamento entre blocos, das listas e dos links (herdam a cor do texto e são sublinhados). O
 * alinhamento, a cor e o tamanho vêm da folha gerada (`style.text`).
 */

import { RichText } from "../render/RichText.tsx";
import type { BlockComponentProps } from "../render/registry.ts";

const PROSE =
  "nx-text min-w-0 break-words space-y-3 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:text-xl [&_h3]:font-semibold [&_h4]:text-lg [&_h4]:font-semibold [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:ps-6 [&_ol]:ps-6 [&_a]:text-inherit [&_a]:underline [&_a]:underline-offset-2";

export function Text({ className, props }: BlockComponentProps) {
  return (
    <div className={`${className} ${PROSE}`}>
      <RichText doc={props.content} />
    </div>
  );
}
