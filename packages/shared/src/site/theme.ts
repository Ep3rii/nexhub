import { z } from "zod";
import {
  contrastRatio,
  MIN_CONTRAST,
  onColorOf,
  type Palette,
  parseHex,
  passes,
  truncate2,
} from "./style/contrast.ts";
import { hexColorSchema } from "./style/style.ts";
import {
  COLOR_TOKENS,
  type ColorToken,
  FIXED_COLORS,
  OVERLAY_ALPHA,
  OVERLAY_OPACITIES,
  type OverlayOpacity,
  THEME_FONTS,
  THEME_RADII,
  THEME_SPACINGS,
} from "./style/tokens.ts";

/**
 * Tema global do site (`ThemeDoc` v1; FR-010d; contracts/blocks.md, "Tema"; research R26).
 * Seis cores `#rrggbb`, fonte, cantos e espaçamento base. Os derivados (`on-<token>` e véus) não
 * são gravados: são calculados aqui e emitidos pelo gerador na folha do tema. Só servidor e editor.
 */

export const themeDocSchema = z
  .object({
    v: z.literal(1),
    colors: z
      .object({
        primary: hexColorSchema,
        secondary: hexColorSchema,
        accent: hexColorSchema,
        surface: hexColorSchema,
        "surface-alt": hexColorSchema,
        text: hexColorSchema,
      })
      .strict(),
    font: z.enum(Object.keys(THEME_FONTS) as [keyof typeof THEME_FONTS, ...(keyof typeof THEME_FONTS)[]]),
    radius: z.enum(THEME_RADII),
    spacing: z.enum(THEME_SPACINGS),
  })
  .strict();
export type ThemeDoc = z.output<typeof themeDocSchema>;

/** Semente: a identidade Nexhub atual (research R26). */
export const THEME_SEED: ThemeDoc = Object.freeze({
  v: 1,
  colors: Object.freeze({
    primary: "#3a3fb8",
    secondary: "#1b1d5c",
    accent: "#22ccee",
    surface: "#ffffff",
    "surface-alt": "#f4f6fb",
    text: "#141634",
  }),
  font: "inter",
  radius: "medium",
  spacing: "normal",
}) as ThemeDoc;

/** Hex de cada um dos oito tokens (as seis cores do tema, branco e preto). */
export function themePalette(theme: ThemeDoc): Palette {
  return { ...theme.colors, white: FIXED_COLORS.white, black: FIXED_COLORS.black };
}

/** `on-<token>` de cada token: branco ou preto, o de maior contraste (`white`/`black` fixos). */
export function themeOnColors(theme: ThemeDoc): Record<ColorToken, string> {
  const palette = themePalette(theme);
  return Object.fromEntries(COLOR_TOKENS.map((t) => [t, onColorOf(t, palette)])) as Record<
    ColorToken,
    string
  >;
}

/** Véu `rgb(R G B / A)` de um hex com a opacidade do conjunto fixo. */
export function veilValue(hex: string, opacity: OverlayOpacity): string | null {
  const rgb = parseHex(hex);
  if (!rgb || !OVERLAY_OPACITIES.includes(opacity)) return null;
  return `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${OVERLAY_ALPHA[opacity]})`;
}

/** Véus derivados `veil-<token>-<60|75|90>` dos oito tokens. */
export function themeVeils(
  theme: ThemeDoc,
): Array<{ token: ColorToken; opacity: OverlayOpacity; value: string }> {
  const palette = themePalette(theme);
  const out: Array<{ token: ColorToken; opacity: OverlayOpacity; value: string }> = [];
  for (const token of COLOR_TOKENS)
    for (const opacity of OVERLAY_OPACITIES) {
      const value = veilValue(palette[token], opacity);
      if (value) out.push({ token, opacity, value });
    }
  return out;
}

/** Problema numa regra do próprio tema (`400 validation/contrast_insufficient`). */
export type ThemeContrastProblem = {
  path: string;
  ratio: number;
  minimum: number;
  foreground: string;
  background: string;
};

/** Pares obrigatórios do tema: `text` sobre `surface` e `surface-alt`; `primary` sobre `surface`. */
export const THEME_RULES: ReadonlyArray<{ fg: "text" | "primary"; bg: "surface" | "surface-alt" }> = [
  { fg: "text", bg: "surface" },
  { fg: "text", bg: "surface-alt" },
  { fg: "primary", bg: "surface" },
];

export function checkThemeRules(theme: ThemeDoc): ThemeContrastProblem[] {
  const problems: ThemeContrastProblem[] = [];
  for (const rule of THEME_RULES) {
    const fg = theme.colors[rule.fg];
    const bg = theme.colors[rule.bg];
    const ratio = contrastRatio(fg, bg);
    if (!passes(ratio, MIN_CONTRAST))
      problems.push({
        path: `colors.${rule.fg}`,
        ratio: truncate2(ratio),
        minimum: MIN_CONTRAST,
        foreground: fg,
        background: bg,
      });
  }
  return problems;
}
