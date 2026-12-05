/**
 * Tabelas fechadas de estilo (contracts/blocks.md, "Estilo" e "Geração das folhas de estilo";
 * research R23, R26). Fonte única dos valores aceitos pelo esquema (style.ts) e do texto CSS que o
 * gerador (generate.ts) emite. Puro e sem Zod. Nada aqui vem do documento: só chaves conhecidas
 * viram texto CSS fixo.
 */

export const COLOR_TOKENS = [
  "primary",
  "secondary",
  "accent",
  "surface",
  "surface-alt",
  "text",
  "white",
  "black",
] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];

/** As seis cores editáveis do tema (`white` e `black` são fixas). */
export const THEME_COLOR_KEYS = ["primary", "secondary", "accent", "surface", "surface-alt", "text"] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

export const FIXED_COLORS = { white: "#ffffff", black: "#000000" } as const;

export const HEX_COLOR = /^#[0-9a-f]{6}$/;

export const SPACES = ["0", "1", "2", "3", "4", "6", "8", "12"] as const;
export type Space = (typeof SPACES)[number];

export const TEXT_SIZES = ["sm", "base", "lg", "xl", "2xl", "3xl"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
/** Tamanhos de "texto grande" (mínimo de contraste 3:1). */
export const LARGE_TEXT_SIZES: readonly TextSize[] = ["xl", "2xl", "3xl"];

export const TEXT_ALIGNS = ["start", "center", "end"] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

export const BORDER_WIDTHS = ["1", "2", "4"] as const;
export type BorderWidth = (typeof BORDER_WIDTHS)[number];

export const RADII = ["none", "sm", "md", "lg", "xl", "full"] as const;
export type Radius = (typeof RADII)[number];

export const SHADOWS = ["none", "sm", "md", "lg"] as const;
export type Shadow = (typeof SHADOWS)[number];

export const BG_FITS = ["cover", "contain"] as const;
export type BgFit = (typeof BG_FITS)[number];

export const BG_POSITIONS = ["center", "top", "bottom"] as const;
export type BgPosition = (typeof BG_POSITIONS)[number];

export const OVERLAY_OPACITIES = [60, 75, 90] as const;
export type OverlayOpacity = (typeof OVERLAY_OPACITIES)[number];

export const SCREEN_SIZES = ["mobile", "tablet", "desktop"] as const;
export type ScreenSize = (typeof SCREEN_SIZES)[number];

// ------------------------------------------------------------------ contêineres

export const SECTION_LAYOUTS = ["1", "1-1", "1-2", "2-1", "1-3", "3-1", "1-1-1", "1-2-1", "1-1-1-1"] as const;
export type SectionLayout = (typeof SECTION_LAYOUTS)[number];

/** Quantidade de colunas de cada layout. */
export function layoutColumns(layout: SectionLayout): number {
  return layout.split("-").length;
}

export const SECTION_WIDTHS = ["contained", "full"] as const;
export const STACK_ON = ["mobile", "tablet", "never"] as const;
export type StackOn = (typeof STACK_ON)[number];

// ------------------------------------------------------------------ texto CSS (gerador)

const has = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === "string" && (list as readonly string[]).includes(v);

export const isColorToken = (v: unknown): v is ColorToken => has(COLOR_TOKENS, v);
export const isSpace = (v: unknown): v is Space => has(SPACES, v);
export const isTextSize = (v: unknown): v is TextSize => has(TEXT_SIZES, v);
export const isTextAlign = (v: unknown): v is TextAlign => has(TEXT_ALIGNS, v);
export const isBorderWidth = (v: unknown): v is BorderWidth => has(BORDER_WIDTHS, v);
export const isRadius = (v: unknown): v is Radius => has(RADII, v);
export const isShadow = (v: unknown): v is Shadow => has(SHADOWS, v);
export const isBgFit = (v: unknown): v is BgFit => has(BG_FITS, v);
export const isBgPosition = (v: unknown): v is BgPosition => has(BG_POSITIONS, v);
export const isSectionLayout = (v: unknown): v is SectionLayout => has(SECTION_LAYOUTS, v);
export const isStackOn = (v: unknown): v is StackOn => has(STACK_ON, v);
export const isOverlayOpacity = (v: unknown): v is OverlayOpacity =>
  typeof v === "number" && (OVERLAY_OPACITIES as readonly number[]).includes(v);

export const colorVar = (t: ColorToken) => `var(--nx-c-${t})`;
export const onColorVar = (t: ColorToken) => `var(--nx-on-${t})`;
export const veilVar = (t: ColorToken, o: OverlayOpacity) => `var(--nx-veil-${t}-${o})`;
export const spaceVar = (s: Space) => `var(--nx-space-${s})`;
export const textSizeVar = (s: TextSize) => `var(--nx-text-${s})`;
export const radiusVar = (r: Radius) => `var(--nx-radius-${r})`;
export const shadowValue = (s: Shadow) => (s === "none" ? "none" : `var(--nx-shadow-${s})`);
export const borderWidthValue = (w: BorderWidth) => `${w}px`;

/** Alfa CSS de cada opacidade de véu. */
export const OVERLAY_ALPHA: Record<OverlayOpacity, string> = { 60: "0.6", 75: "0.75", 90: "0.9" };

/** `grid-template-columns` de cada layout de `Section` (tabela fixa). */
export const SECTION_GRID: Record<SectionLayout, string> = {
  "1": "minmax(0,1fr)",
  "1-1": "repeat(2,minmax(0,1fr))",
  "1-2": "minmax(0,1fr) minmax(0,2fr)",
  "2-1": "minmax(0,2fr) minmax(0,1fr)",
  "1-3": "minmax(0,1fr) minmax(0,3fr)",
  "3-1": "minmax(0,3fr) minmax(0,1fr)",
  "1-1-1": "repeat(3,minmax(0,1fr))",
  "1-2-1": "minmax(0,1fr) minmax(0,2fr) minmax(0,1fr)",
  "1-1-1-1": "repeat(4,minmax(0,1fr))",
};
/** Colunas empilhadas. */
export const STACKED_GRID = "1fr";
/** `grid-template-columns` de uma `Grid` com `n` colunas (1–4). */
export const GRID_COLUMNS: Record<number, string> = {
  1: "minmax(0,1fr)",
  2: "repeat(2,minmax(0,1fr))",
  3: "repeat(3,minmax(0,1fr))",
  4: "repeat(4,minmax(0,1fr))",
};

/** Condições de `@container nx` (tabela fixa; celular < 640, tablet 640–1023, computador ≥ 1024). */
export const CONTAINER_CONDITIONS = {
  mobile: "max-width: 639.98px",
  tablet: "min-width: 640px) and (max-width: 1023.98px",
  desktop: "min-width: 1024px",
  belowDesktop: "max-width: 1023.98px",
} as const;
export type ContainerCondition = keyof typeof CONTAINER_CONDITIONS;
/** Ordem fixa dos blocos `@container` na folha. */
export const CONTAINER_ORDER: readonly ContainerCondition[] = ["belowDesktop", "desktop", "tablet", "mobile"];

// ------------------------------------------------------------------ escalas do tema

export const THEME_FONTS = {
  inter: '"Inter Variable", "Segoe UI", system-ui, sans-serif',
  system: 'system-ui, "Segoe UI", Roboto, sans-serif',
} as const;
export type ThemeFont = keyof typeof THEME_FONTS;

export const THEME_RADII = ["none", "small", "medium", "large"] as const;
export type ThemeRadius = (typeof THEME_RADII)[number];
export const THEME_SPACINGS = ["compact", "normal", "relaxed"] as const;
export type ThemeSpacing = (typeof THEME_SPACINGS)[number];

/** Multiplicador da escala de cantos por opção do tema. */
export const RADIUS_FACTOR: Record<ThemeRadius, number> = { none: 0, small: 0.5, medium: 1, large: 1.5 };
/** Raio base de cada token em rem (antes do multiplicador); `full` é fixo. */
export const RADIUS_BASE_REM: Record<Exclude<Radius, "full">, number> = {
  none: 0,
  sm: 0.25,
  md: 0.5,
  lg: 0.75,
  xl: 1,
};
export const RADIUS_FULL = "9999px";

/** Multiplicador da escala de espaçamento por opção do tema; a unidade é 0,25 rem. */
export const SPACING_FACTOR: Record<ThemeSpacing, number> = { compact: 0.75, normal: 1, relaxed: 1.25 };
export const SPACE_UNIT_REM = 0.25;

export const TEXT_SIZE_REM: Record<TextSize, string> = {
  sm: "0.875rem",
  base: "1rem",
  lg: "1.125rem",
  xl: "1.5rem",
  "2xl": "1.875rem",
  "3xl": "2.25rem",
};

export const SHADOW_VALUES: Record<Exclude<Shadow, "none">, string> = {
  sm: "0 1px 2px rgb(0 0 0 / 0.08)",
  md: "0 4px 8px rgb(0 0 0 / 0.12)",
  lg: "0 10px 24px rgb(0 0 0 / 0.16)",
};

/** Número em rem com até 4 casas, sem zeros à direita (saída determinística). */
export function rem(n: number): string {
  const v = Math.round(n * 10_000) / 10_000;
  return `${v}rem`;
}
