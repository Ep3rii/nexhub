/**
 * Bloco `SiteLogo` do site público (contracts/blocks.md, "SiteLogo (v1)"; FR-026).
 *
 * O nome do site é lido **na exibição**, de `ctx.siteName` (vindo de `/public/site`), e nunca
 * gravado no documento: trocar o nome nas configurações muda todos os logos sem republicar.
 *
 * - Com imagem resolvida (`props.image`, `src` no padrão de `/media/site/`), mostra o `<img>` com
 *   o nome do site como texto alternativo (sempre, conforme o contrato).
 * - Sem `imageId` (caso da semente de T035), ou com a imagem ausente, mostra o símbolo da marca
 *   (`brand-symbol.tsx`), decorativo quando o nome aparece ao lado e com o nome do site como
 *   rótulo quando não aparece.
 * - `showName` (padrão `true`) mostra o nome ao lado; `linkHome` (padrão `true`) envolve tudo num
 *   link para `#/`.
 */
import type { BlockComponentProps } from "../render/registry.ts";
import { BrandSymbol } from "./brand-symbol.tsx";
import { resolvedImage } from "./Image.tsx";

/** Nome usado se o nome do site vier vazio (não deveria acontecer). */
const FALLBACK_NAME = "Página inicial";

const SIZE = {
  sm: { mark: "h-8 w-auto", name: "text-base" },
  md: { mark: "h-10 w-auto", name: "text-lg" },
  lg: { mark: "h-14 w-auto", name: "text-2xl" },
} as const;

type LogoSize = keyof typeof SIZE;

const sizeOf = (v: unknown): LogoSize => (v === "sm" || v === "lg" ? v : "md");

export function SiteLogo({ className, props, ctx }: BlockComponentProps) {
  const siteName =
    typeof ctx.siteName === "string" && ctx.siteName.trim() !== "" ? ctx.siteName : FALLBACK_NAME;
  const showName = props.showName !== false;
  const linkHome = props.linkHome !== false;
  const size = SIZE[sizeOf(props.size)];
  const image = resolvedImage(props.image);

  const mark =
    image !== null ? (
      <img
        src={image.src}
        width={image.width}
        height={image.height}
        alt={siteName}
        decoding="async"
        className={`${size.mark} max-w-full`}
      />
    ) : (
      <BrandSymbol className={`${size.mark} shrink-0`} {...(showName ? {} : { label: siteName })} />
    );

  const content = (
    <>
      {mark}
      {showName && <span className={`${size.name} font-semibold break-words`}>{siteName}</span>}
    </>
  );

  const inner = "inline-flex max-w-full min-w-0 items-center gap-3";
  return (
    <div className={`${className} nx-site-logo min-w-0`}>
      {linkHome ? (
        <a
          href="#/"
          className={`${inner} text-inherit no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--nx-c-text)]`}
        >
          {content}
        </a>
      ) : (
        <span className={inner}>{content}</span>
      )}
    </div>
  );
}
