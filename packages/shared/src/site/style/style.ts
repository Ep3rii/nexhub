import { z } from "zod";
import {
  BG_FITS,
  BG_POSITIONS,
  BORDER_WIDTHS,
  COLOR_TOKENS,
  type ColorToken,
  HEX_COLOR,
  OVERLAY_OPACITIES,
  RADII,
  SCREEN_SIZES,
  SHADOWS,
  SPACES,
  TEXT_ALIGNS,
  TEXT_SIZES,
} from "./tokens.ts";

/**
 * Esquema fechado da aparência de cada nó (`StyleSpec`) e das opções por tamanho de tela
 * (`Responsive`) (FR-010, FR-010b; contracts/blocks.md, "Estilo"; research R23). Nada de CSS,
 * classe, `url` ou nome de cor: só tokens das tabelas de tokens.ts e `{ hex }` `#rrggbb`
 * normalizado em minúsculas. Valor fora disso = `content_invalid` ao gravar.
 */

export type Color = { token: ColorToken } | { hex: string };

/** Cor hexadecimal `#rrggbb`; aceita maiúsculas na entrada e grava em minúsculas. */
export const hexColorSchema = z
  .string()
  .transform((s) => s.toLowerCase())
  .pipe(z.string().regex(HEX_COLOR, "Use uma cor no formato #RRGGBB."));

export const colorTokenSchema = z.enum(COLOR_TOKENS);

export const colorSchema: z.ZodType<Color> = z.union([
  z.object({ token: colorTokenSchema }).strict(),
  z.object({ hex: hexColorSchema }).strict(),
]);

export const spaceSchema = z.enum(SPACES);

const overlaySchema = z
  .object({
    color: colorSchema,
    opacity: z.literal(OVERLAY_OPACITIES),
  })
  .strict();

const bgImageSchema = z
  .object({
    imageId: z.number().int().positive(),
    fit: z.enum(BG_FITS),
    position: z.enum(BG_POSITIONS),
    overlay: overlaySchema.optional(),
  })
  .strict();

export const styleSpecSchema = z
  .object({
    bg: z.object({ color: colorSchema.optional(), image: bgImageSchema.optional() }).strict().optional(),
    text: z
      .object({
        color: colorSchema.optional(),
        size: z.enum(TEXT_SIZES).optional(),
        align: z.enum(TEXT_ALIGNS).optional(),
      })
      .strict()
      .optional(),
    padding: z.object({ y: spaceSchema.optional(), x: spaceSchema.optional() }).strict().optional(),
    margin: z.object({ top: spaceSchema.optional(), bottom: spaceSchema.optional() }).strict().optional(),
    border: z
      .object({ width: z.enum(BORDER_WIDTHS), color: colorSchema })
      .strict()
      .optional(),
    radius: z.enum(RADII).optional(),
    shadow: z.enum(SHADOWS).optional(),
  })
  .strict();
export type StyleSpec = z.infer<typeof styleSpecSchema>;

export const HIDE_ALL_MESSAGE = "O bloco ficaria oculto em todas as telas.";

export const responsiveSchema = z
  .object({
    hide: z
      .object(
        Object.fromEntries(SCREEN_SIZES.map((s) => [s, z.literal(true).optional()])) as Record<
          (typeof SCREEN_SIZES)[number],
          z.ZodOptional<z.ZodLiteral<true>>
        >,
      )
      .strict()
      .optional(),
  })
  .strict()
  .refine((r) => !(r.hide?.mobile && r.hide.tablet && r.hide.desktop), {
    message: HIDE_ALL_MESSAGE,
    path: ["hide"],
  });
export type Responsive = z.infer<typeof responsiveSchema>;

/** Imagem resolvida que o servidor acrescenta ao lado de `imageId` nas respostas (blocks.md). */
export type ResolvedImage = { id: number; src: string; width: number; height: number };

/** Padrão do `src` de imagem aceito pelo renderizador e pelo gerador. */
export const MEDIA_SRC = /^\/media\/site\/[0-9a-f]{64}\.(png|jpg|webp)$/;
