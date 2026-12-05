/**
 * Rodapé do site (research R20; FR-025; contracts/blocks.md, "Regras de exibição").
 *
 * Componente neutro, o mesmo no casco público e na pré-visualização do painel. O conteúdo vem do
 * documento `footer` publicado (ou em rascunho, na prévia), exibido pelo `renderDoc` com a classe
 * `nx-s-footer`, dentro do marco `contentinfo`. Nada institucional fica fixo aqui (SC-003).
 */
import type { ReactNode } from "react";
import { type RenderContext, renderDoc } from "../render/renderDoc.tsx";

export interface FooterProps {
  /** Documento `footer` vindo da rede (não confiável). */
  doc: unknown;
  ctx: RenderContext;
}

export function Footer({ doc, ctx }: FooterProps): ReactNode {
  return <footer className="nx-footer mt-auto">{renderDoc(doc, ctx)}</footer>;
}
