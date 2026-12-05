import type { ReactNode } from "react";
import { cspNonce } from "../../../../csp.ts";

/**
 * O único CSS dinâmico da pré-visualização (research R3): um `<style>` com o nonce desta resposta,
 * aceito pela CSP `style-src 'self' 'nonce-…'` sem `'unsafe-inline'`. O conteúdo é texto (React
 * escreve `textContent`), gerado por stylesheet.ts.
 */
export function PreviewStyles({ css }: { css: string }): ReactNode {
  if (css === "") return null;
  return (
    <style nonce={cspNonce()} data-nx-preview="">
      {css}
    </style>
  );
}
