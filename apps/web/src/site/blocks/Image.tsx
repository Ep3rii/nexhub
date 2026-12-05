/**
 * Bloco `Image` do site público (contracts/blocks.md, "Image (v1)" e "Documento resolvido";
 * FR-015, FR-047).
 *
 * A imagem chega resolvida pelo servidor em `props.image = { id, src, width, height }`. O `src`
 * só é aceito se casa `^/media/site/<sha256>.<png|jpg|webp>$` e as dimensões só se forem inteiros
 * positivos; fora disso (ou sem imagem resolvida, ex.: imagem apagada) o bloco é omitido. O
 * `<img>` leva `width`/`height` (reserva o espaço, sem salto de layout), `loading="lazy"` e
 * `decoding="async"`. Decorativa → `alt=""`; com `caption`, vira `<figure>` com `<figcaption>`.
 *
 * O `link` opcional é montado por `SiteLink` (destino indisponível: a imagem fica sem link). Uma
 * imagem decorativa (ou sem `alt`) não ganha link, porque o link ficaria sem nome acessível.
 */

import { SiteLink } from "../render/Link.tsx";
import type { BlockComponentProps } from "../render/registry.ts";

/** `src` aceito para imagens do site (contracts/blocks.md, "Documento resolvido"). */
export const SITE_IMAGE_SRC = /^\/media\/site\/[0-9a-f]{64}\.(png|jpg|webp)$/;

/** Teto defensivo das dimensões declaradas (as imagens são reduzidas no envio). */
const MAX_DIMENSION = 20_000;

export interface ResolvedImage {
  src: string;
  width: number;
  height: number;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isDimension = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_DIMENSION;

/** Imagem resolvida e conferida (`src` no padrão, dimensões válidas) ou `null`. */
export function resolvedImage(image: unknown): ResolvedImage | null {
  if (!isObject(image)) return null;
  const { src, width, height } = image;
  if (typeof src !== "string" || !SITE_IMAGE_SRC.test(src)) return null;
  if (!isDimension(width) || !isDimension(height)) return null;
  return { src, width, height };
}

/** Texto não vazio (depois de aparar), com teto de tamanho, ou `null`. */
export function textOf(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  return value.length > max ? value.slice(0, max) : value;
}

const SIZE_CLASS = {
  sm: "max-w-xs",
  md: "max-w-md",
  lg: "max-w-2xl",
  full: "",
} as const;

type ImageSize = keyof typeof SIZE_CLASS;

const sizeOf = (v: unknown): ImageSize => (v === "sm" || v === "lg" || v === "full" ? v : "md");

export function Image({ className, props }: BlockComponentProps) {
  const image = resolvedImage(props.image);
  if (image === null) return null;

  const decorative = props.decorative === true;
  const alt = decorative ? "" : (textOf(props.alt, 300) ?? "");
  const caption = textOf(props.caption, 300);

  const img = (
    <img
      src={image.src}
      width={image.width}
      height={image.height}
      alt={alt}
      loading="lazy"
      decoding="async"
      className="block h-auto w-full"
    />
  );
  // Sem texto alternativo (decorativa, ou rascunho com `alt` vazio) o link ficaria sem nome
  // acessível: a imagem aparece sem link.
  const content =
    alt !== "" && props.link !== undefined ? (
      <SiteLink link={props.link} className="block">
        {img}
      </SiteLink>
    ) : (
      img
    );

  return (
    <figure className={`${className} nx-image m-0 w-full min-w-0 ${SIZE_CLASS[sizeOf(props.size)]}`}>
      {content}
      {caption !== null && <figcaption className="mt-2 text-sm">{caption}</figcaption>}
    </figure>
  );
}
