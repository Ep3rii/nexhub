/**
 * Cabeçalho do site (research R20; FR-025, FR-026; contracts/blocks.md, "Regras de exibição").
 *
 * Componente neutro: o casco público e a pré-visualização do painel usam o mesmo. O conteúdo vem
 * do documento `header` publicado (ou em rascunho, na prévia), exibido pelo `renderDoc` com a
 * classe `nx-s-header`; nada institucional fica fixo aqui (SC-003). A aparência vem das folhas
 * geradas (tema e cabeçalho), nunca de estilo inline.
 *
 * `children` recebe o que o casco põe junto do cabeçalho, dentro do mesmo marco `banner`: o
 * menu (`Nav`) e as ações de sessão (Entrar/Sair).
 */
import type { ReactNode } from "react";
import { type RenderContext, renderDoc } from "../render/renderDoc.tsx";

export interface HeaderProps {
  /** Documento `header` vindo da rede (não confiável). */
  doc: unknown;
  ctx: RenderContext;
  /** Menu e ações exibidos abaixo do documento do cabeçalho. */
  children?: ReactNode;
}

export function Header({ doc, ctx, children }: HeaderProps): ReactNode {
  return (
    <header className="nx-header">
      {renderDoc(doc, ctx)}
      {children ? (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--nx-c-surface)] px-4 py-1 text-[var(--nx-c-text)]">
          {children}
        </div>
      ) : null}
    </header>
  );
}
