/**
 * Link do site (FR-009, FR-047; contracts/blocks.md, "Link"; research R4, R8).
 *
 * O `href` é montado **só** aqui, por `hrefFor` do `shared` (puro, sem Zod). Um `href` pronto que
 * venha nos dados é ignorado: o link é sempre recomposto a partir de `kind` e dos campos dele.
 * Qualquer falha na montagem (forma desconhecida, `javascript:`, página sem `slug`,
 * `unavailable`…) omite o `<a>` e mantém só o texto. Links externos (`url`) abrem em nova aba,
 * com `rel="noopener noreferrer"` e o aviso "(abre em nova aba)" para leitores de tela;
 * `mailto:`, `tel:` e páginas internas não abrem aba.
 */
import { hrefFor, isExternalLink } from "@nexhub/shared/site/link-check";
import type { ReactNode } from "react";

export { hrefFor };

/** Destino montado de um link, ou `null` quando não dá para montar com segurança. */
export type LinkTarget = { href: string; external: boolean };

/** Monta o destino de um link vindo dos dados (não confiável). */
export function linkTarget(link: unknown): LinkTarget | null {
  const href = hrefFor(link);
  if (href === null) return null;
  return { href, external: isExternalLink(link) };
}

/** Texto do aviso de nova aba (lido só por leitores de tela). */
export const NEW_TAB_NOTICE = "(abre em nova aba)";

export interface SiteLinkProps {
  /** Link como veio do documento resolvido (não confiável). */
  link: unknown;
  children?: ReactNode;
  /** Classes fixas do componente que usa o link (nunca vindas dos dados). */
  className?: string;
}

/**
 * `<a>` com o `href` recomposto; sem destino válido, devolve só o conteúdo, como texto. Quem
 * precisa omitir o bloco inteiro quando o destino é indisponível (ex.: `Button`) confere antes
 * com `linkTarget`.
 */
export function SiteLink({ link, children, className }: SiteLinkProps): ReactNode {
  const target = linkTarget(link);
  if (target === null) return <>{children}</>;
  if (target.external) {
    return (
      <a href={target.href} className={className} target="_blank" rel="noopener noreferrer">
        {children}
        <span className="sr-only"> {NEW_TAB_NOTICE}</span>
      </a>
    );
  }
  return (
    <a href={target.href} className={className}>
      {children}
    </a>
  );
}
