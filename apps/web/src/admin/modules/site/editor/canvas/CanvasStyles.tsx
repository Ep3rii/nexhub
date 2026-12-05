import type { Doc } from "@nexhub/shared/site/doc";
import { generateNodeCss, generateThemeCss } from "@nexhub/shared/site/style/generate";
import { useMemo } from "react";
import { cspNonce } from "../../../../../csp.ts";
import { withoutHide } from "./widths.ts";

/**
 * Folha do canvas (research R3, R4): o CSS dos nós do rascunho e o do tema, gerados no navegador
 * pelo **mesmo gerador puro** do servidor (`generateNodeCss`/`generateThemeCss`), num **único**
 * `<style nonce>` com o nonce desta resposta (`cspNonce()`, o mesmo da Radix e do dnd-kit). É o
 * único CSS dinâmico do painel; a CSP global continua sem `'unsafe-inline'`.
 *
 * - O tema entra primeiro (variáveis em `.nx-site`), depois os nós.
 * - No canvas, `responsive.hide` não vira `display:none`: o nó oculto fica visível, esmaecido e
 *   com o selo (NodeFrame). Por isso a folha de nós é gerada de uma cópia sem `hide`.
 * - Documento acima do teto da folha (não acontece com documentos válidos): fica só o tema, sem
 *   derrubar o editor.
 */
export function canvasCss(doc: Doc, theme: unknown): string {
  let nodes = "";
  try {
    nodes = generateNodeCss(withoutHide(doc), doc.scope);
  } catch {
    nodes = "";
  }
  let themeCss = "";
  try {
    themeCss = generateThemeCss(theme);
  } catch {
    themeCss = "";
  }
  return themeCss + nodes;
}

export function CanvasStyles({ doc, theme }: { doc: Doc; theme: unknown }) {
  const css = useMemo(() => canvasCss(doc, theme), [doc, theme]);
  return (
    <style nonce={cspNonce()} data-canvas-styles="">
      {css}
    </style>
  );
}
