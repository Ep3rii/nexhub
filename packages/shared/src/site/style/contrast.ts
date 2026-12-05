import { type AnyNodeDef, nodeDef } from "../nodes/index.ts";
import type { Color } from "./style.ts";
import {
  type ColorToken,
  FIXED_COLORS,
  HEX_COLOR,
  isColorToken,
  isOverlayOpacity,
  isTextSize,
  LARGE_TEXT_SIZES,
  type TextSize,
} from "./tokens.ts";

/**
 * Contraste (D2, FR-010, FR-042; contracts/blocks.md, "Contraste"; research R24). A mesma função
 * pura no servidor (gravação, publicação, restauração, tema) e na interface (campo Color).
 *
 * - Luminância relativa e razão da WCAG 2.x, sem arredondar (4,499 falha).
 * - Mínimo 4,5:1; 3:1 quando o tamanho efetivo do texto do nó é `xl`, `2xl` ou `3xl`.
 * - Cores efetivas, percorrendo a árvore:
 *   - fundo = o do nó (cor; véu, se há imagem; ou o fundo próprio do componente, como o do
 *     `Button`), senão o do ancestral mais próximo, senão `surface` do tema;
 *   - texto = a do nó; senão a cor explícita de um ancestral; senão a automática do fundo
 *     próprio mais próximo (`on-<token>` quando o fundo é token, `text` do tema quando é hex);
 *     senão `text` do tema. Um componente com fundo próprio (ex.: `Button`) não herda cor
 *     explícita: sem cor no próprio nó, usa a automática do seu fundo.
 * - Imagem de fundo: com texto por cima sem fundo próprio, o véu é obrigatório
 *   (`contrast_image_overlay`); o fundo efetivo é o véu composto sobre preto e sobre branco, e os
 *   dois precisam passar.
 *
 * O gerador de CSS (generate.ts) segue a mesma regra de cor automática (`autoTextColor`).
 */

export type Rgb = readonly [number, number, number];

/** Paleta resolvida: o hex de cada um dos oito tokens (seis do tema + branco e preto). */
export type Palette = Record<ColorToken, string>;

export const MIN_CONTRAST = 4.5;
export const MIN_CONTRAST_LARGE = 3;

export function parseHex(hex: unknown): Rgb | null {
  if (typeof hex !== "string" || !HEX_COLOR.test(hex)) return null;
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

export function toHex(rgb: Rgb): string {
  return `#${rgb
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function linear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Luminância relativa da WCAG 2.x (canais 0–255, aceita frações do véu composto). */
export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

/** Razão de contraste sem arredondar (1 a 21). */
export function contrastRatio(a: Rgb | string, b: Rgb | string): number {
  const ra = typeof a === "string" ? parseHex(a) : a;
  const rb = typeof b === "string" ? parseHex(b) : b;
  if (!ra || !rb) return 1;
  const la = relativeLuminance(ra);
  const lb = relativeLuminance(rb);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export function minimumFor(size: TextSize): number {
  return LARGE_TEXT_SIZES.includes(size) ? MIN_CONTRAST_LARGE : MIN_CONTRAST;
}

/** Comparação sem arredondar: 4,499 não passa em 4,5. */
export function passes(ratio: number, minimum: number): boolean {
  return ratio >= minimum;
}

/** Branco ou preto, o de maior contraste com `hex` (cor "sobre" automática). */
export function bestOn(hex: string): "#ffffff" | "#000000" {
  return contrastRatio(hex, FIXED_COLORS.white) > contrastRatio(hex, FIXED_COLORS.black)
    ? "#ffffff"
    : "#000000";
}

/** Cor "sobre" de cada token; `white` e `black` têm `on-` fixos. */
export function onColorOf(token: ColorToken, palette: Palette): string {
  if (token === "white") return FIXED_COLORS.black;
  if (token === "black") return FIXED_COLORS.white;
  return bestOn(palette[token]);
}

/** Composição do véu: `a·C + (1−a)·P`. */
export function compositeOver(color: Rgb, alpha: number, base: Rgb): Rgb {
  return [
    alpha * color[0] + (1 - alpha) * base[0],
    alpha * color[1] + (1 - alpha) * base[1],
    alpha * color[2] + (1 - alpha) * base[2],
  ];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Hex de uma `Color` com a paleta; `null` se a cor não é válida. */
export function resolveColor(c: unknown, palette: Palette): string | null {
  if (!isObject(c)) return null;
  if (isColorToken(c.token)) return palette[c.token];
  if (typeof c.hex === "string" && HEX_COLOR.test(c.hex)) return c.hex;
  return null;
}

/**
 * Cor automática do texto sobre um fundo próprio: `on-<token>` quando o fundo é token, `text` do
 * tema quando é hex. Devolve a forma simbólica (para o gerador) — sem resolver o tema.
 */
export type AutoText = { on: ColorToken } | { token: "text" };
export function autoTextColor(bg: Color): AutoText {
  return "token" in bg && isColorToken(bg.token) ? { on: bg.token } : { token: "text" };
}

function resolveAuto(a: AutoText, palette: Palette): string {
  return "on" in a ? onColorOf(a.on, palette) : palette.text;
}

/**
 * Fundo próprio de um nó (o que redefine a cor automática do texto): véu da imagem de fundo, cor
 * de fundo ou fundo do componente. `image` sem véu devolve `{ image: true }`.
 */
export type OwnBackground =
  | { kind: "color"; color: Color; component: boolean }
  | { kind: "veil"; color: Color; opacity: 60 | 75 | 90 }
  | { kind: "image" };

export function ownBackground(
  node: { type?: unknown; props?: unknown; style?: unknown },
  def: AnyNodeDef | undefined = nodeDef(node.type),
): OwnBackground | null {
  const style = isObject(node.style) ? node.style : {};
  const bg = isObject(style.bg) ? style.bg : {};
  if (isObject(bg.image)) {
    const o = bg.image.overlay;
    if (isObject(o) && isOverlayOpacity(o.opacity) && isValidColor(o.color))
      return { kind: "veil", color: o.color as Color, opacity: o.opacity };
    return { kind: "image" };
  }
  if (isValidColor(bg.color)) return { kind: "color", color: bg.color as Color, component: false };
  const token = def?.defaultBackground && isObject(node.props) ? def.defaultBackground(node.props) : null;
  if (token && isColorToken(token)) return { kind: "color", color: { token }, component: true };
  return null;
}

function isValidColor(c: unknown): boolean {
  if (!isObject(c)) return false;
  const keys = Object.keys(c);
  if (keys.length !== 1) return false;
  return isColorToken(c.token) || (typeof c.hex === "string" && HEX_COLOR.test(c.hex));
}

// ------------------------------------------------------------------ verificação da árvore

export type ContrastReason = "contrast_insufficient" | "contrast_image_overlay";

export type ContrastProblem = {
  path: string;
  reason: ContrastReason;
  /** Razão truncada em duas casas (o valor exato decide; este é o exibido). */
  ratio?: number;
  minimum?: number;
  foreground?: string;
  background?: string;
};

export type ContrastEntry = {
  path: string;
  id: string;
  ok: boolean;
  reason?: ContrastReason;
  ratio: number;
  minimum: number;
  foreground: string;
  background: string;
};

type Bg =
  | { kind: "solid"; rgb: Rgb }
  | { kind: "veil"; layers: [Rgb, Rgb] }
  | { kind: "image"; path: string };

type Ctx = {
  bg: Bg;
  explicit: string | null; // cor de texto explícita herdada
  auto: string; // cor automática herdada
  size: TextSize;
};

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

export const truncate2 = (r: number) => Math.floor(r * 100 + 1e-9) / 100;

/**
 * `textBearing` recebe as props como estão no documento (o campo Color e o editor chamam com
 * props ainda incompletas). Se o predicado falha com props malformadas, o nó é tratado como
 * portador de texto: na dúvida, verifica (nunca deixa um texto escapar do contraste).
 */
function bearsText(def: AnyNodeDef, props: Record<string, unknown>): boolean {
  try {
    return def.textBearing(props);
  } catch {
    return true;
  }
}

type NodeLike = { id?: unknown; type?: unknown; props?: unknown; style?: unknown; children?: unknown };

/**
 * Todas as medições dos nós que exibem texto (`textBearing` do registro), com o resultado.
 * Usada pelo campo Color (mostra a razão atual e o mínimo) e por `checkDocContrast`.
 */
export function contrastReport(doc: { nodes: unknown }, palette: Palette): ContrastEntry[] {
  const out: ContrastEntry[] = [];
  const root: Ctx = {
    bg: { kind: "solid", rgb: parseHex(palette.surface) ?? WHITE },
    explicit: null,
    auto: palette.text,
    size: "base",
  };
  const visit = (list: unknown, prefix: string, ctx: Ctx) => {
    if (!Array.isArray(list)) return;
    list.forEach((raw, i) => {
      if (!isObject(raw)) return;
      const node = raw as NodeLike;
      const path = prefix ? `${prefix}.children[${i}]` : `nodes[${i}]`;
      const def = nodeDef(node.type);
      if (!def) return;
      const style = isObject(node.style) ? node.style : {};
      const text = isObject(style.text) ? style.text : {};
      const own = ownBackground(node, def);
      const here: Ctx = { ...ctx };

      if (own) {
        if (own.kind === "color") {
          const hex = resolveColor(own.color, palette);
          if (hex) here.bg = { kind: "solid", rgb: parseHex(hex)! };
          here.auto = resolveAuto(autoTextColor(own.color), palette);
          if (own.component) here.explicit = null;
        } else if (own.kind === "veil") {
          const c = parseHex(resolveColor(own.color, palette));
          if (c) {
            const a = own.opacity / 100;
            here.bg = { kind: "veil", layers: [compositeOver(c, a, BLACK), compositeOver(c, a, WHITE)] };
          }
          here.auto = resolveAuto(autoTextColor(own.color), palette);
        } else {
          here.bg = { kind: "image", path };
          here.auto = palette.text;
        }
      }
      const explicitHere = resolveColor(text.color, palette);
      if (explicitHere) here.explicit = explicitHere;
      if (isTextSize(text.size)) here.size = text.size;

      const props = isObject(node.props) ? node.props : {};
      if (bearsText(def, props)) {
        const fg = here.explicit ?? here.auto;
        const minimum = minimumFor(here.size);
        const id = typeof node.id === "string" ? node.id : "";
        if (here.bg.kind === "image") {
          out.push({
            path,
            id,
            ok: false,
            reason: "contrast_image_overlay",
            ratio: 1,
            minimum,
            foreground: fg,
            background: here.bg.path,
          });
        } else {
          const layers: Rgb[] = here.bg.kind === "solid" ? [here.bg.rgb] : here.bg.layers;
          let worst = Number.POSITIVE_INFINITY;
          let worstBg: Rgb = layers[0]!;
          for (const layer of layers) {
            const r = contrastRatio(fg, layer);
            if (r < worst) {
              worst = r;
              worstBg = layer;
            }
          }
          const ok = passes(worst, minimum);
          out.push({
            path,
            id,
            ok,
            ...(ok ? {} : { reason: "contrast_insufficient" as const }),
            ratio: worst,
            minimum,
            foreground: fg,
            background: toHex(worstBg),
          });
        }
      }
      visit(node.children, path, here);
    });
  };
  visit(doc.nodes, "", root);
  return out;
}

/**
 * Problemas de contraste do documento (`400 validation/contrast_insufficient` ou
 * `contrast_image_overlay`). A falta de véu é informada uma vez, no caminho do nó com a imagem.
 */
export function checkDocContrast(doc: { nodes: unknown }, palette: Palette): ContrastProblem[] {
  const problems: ContrastProblem[] = [];
  const overlayReported = new Set<string>();
  for (const e of contrastReport(doc, palette)) {
    if (e.ok) continue;
    if (e.reason === "contrast_image_overlay") {
      if (overlayReported.has(e.background)) continue;
      overlayReported.add(e.background);
      problems.push({ path: e.background, reason: "contrast_image_overlay" });
    } else {
      problems.push({
        path: e.path,
        reason: "contrast_insufficient",
        ratio: truncate2(e.ratio),
        minimum: e.minimum,
        foreground: e.foreground,
        background: e.background,
      });
    }
  }
  return problems;
}

/** Motivo da recusa quando há problemas (a falta de véu tem prioridade). */
export function contrastReason(problems: ContrastProblem[]): ContrastReason | null {
  if (problems.length === 0) return null;
  return problems.some((p) => p.reason === "contrast_image_overlay")
    ? "contrast_image_overlay"
    : "contrast_insufficient";
}
