/**
 * Bloco `LinkBar` do site público (contracts/blocks.md, "LinkBar (v1)"; FR-009, FR-025).
 *
 * Exibido como `<nav>` com uma lista. Com `title`, o título vira um `<h2>` visualmente pequeno que
 * nomeia a `nav` (`aria-labelledby`); sem título, a `nav` recebe um nome padrão. Os itens sem
 * rótulo ou com destino que não monta (inclusive `unavailable`: página não publicada ou restrita
 * para quem vê) somem. Sem nenhum item exibível, o bloco não aparece.
 */
import { useId } from "react";
import { linkTarget, SiteLink } from "../render/Link.tsx";
import type { BlockComponentProps } from "../render/registry.ts";
import { textOf } from "./Image.tsx";

/** Limite de itens do formato (contracts/blocks.md); acima dele o excedente é ignorado. */
const MAX_ITEMS = 20;

/** Nome da `nav` quando não há título. */
const FALLBACK_LABEL = "Links";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function LinkBar({ className, props }: BlockComponentProps) {
  const titleId = `nx-lb-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const items = (Array.isArray(props.items) ? props.items : []).slice(0, MAX_ITEMS).flatMap((item, index) => {
    if (!isObject(item)) return [];
    const label = textOf(item.label, 80);
    if (label === null || linkTarget(item.link) === null) return [];
    return [{ index, label, link: item.link }];
  });
  if (items.length === 0) return null;

  const title = textOf(props.title, 80);

  return (
    <nav
      className={`${className} nx-linkbar min-w-0`}
      {...(title !== null ? { "aria-labelledby": titleId } : { "aria-label": FALLBACK_LABEL })}
    >
      {title !== null && (
        <h2 id={titleId} className="mb-2 text-sm font-semibold">
          {title}
        </h2>
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {items.map((item) => (
          // A posição no documento é a identidade do item (o formato não tem ids de item).
          <li key={item.index}>
            <SiteLink
              link={item.link}
              className="inline-flex min-h-6 items-center underline underline-offset-2 hover:no-underline"
            >
              {item.label}
            </SiteLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
