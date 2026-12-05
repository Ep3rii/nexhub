import { type DisplayScope, displayScope } from "../nodes/define.ts";
import { nodeDef } from "../nodes/index.ts";
import { isPermutation } from "../nodes/section.ts";
import { THEME_SEED, type ThemeDoc } from "../theme.ts";
import { autoTextColor, type OwnBackground, onColorOf, ownBackground, parseHex } from "./contrast.ts";
import { MEDIA_SRC } from "./style.ts";
import {
  borderWidthValue,
  COLOR_TOKENS,
  CONTAINER_CONDITIONS,
  CONTAINER_ORDER,
  type ColorToken,
  type ContainerCondition,
  colorVar,
  FIXED_COLORS,
  GRID_COLUMNS,
  HEX_COLOR,
  isBgFit,
  isBgPosition,
  isBorderWidth,
  isColorToken,
  isOverlayOpacity,
  isRadius,
  isSectionLayout,
  isShadow,
  isSpace,
  isStackOn,
  isTextAlign,
  isTextSize,
  layoutColumns,
  OVERLAY_ALPHA,
  OVERLAY_OPACITIES,
  type OverlayOpacity,
  onColorVar,
  RADII,
  RADIUS_BASE_REM,
  RADIUS_FACTOR,
  RADIUS_FULL,
  radiusVar,
  rem,
  SECTION_GRID,
  SHADOW_VALUES,
  SPACE_UNIT_REM,
  SPACES,
  SPACING_FACTOR,
  STACKED_GRID,
  shadowValue,
  spaceVar,
  TEXT_SIZE_REM,
  TEXT_SIZES,
  THEME_COLOR_KEYS,
  THEME_FONTS,
  THEME_RADII,
  THEME_SPACINGS,
  type ThemeColorKey,
  textSizeVar,
  veilVar,
} from "./tokens.ts";

/**
 * Gerador das folhas de estilo do site (contracts/blocks.md, "Geração das folhas de estilo";
 * research R4, R23, R26; FR-010e). Funções puras, usadas pelo servidor (folhas servidas em
 * `/site-css`) e pelo editor (canvas e prévia, num `<style nonce>`).
 *
 * - **Gramática fechada**: só emite pares propriedade/valor das tabelas de tokens.ts, ids que casam
 *   `^[a-z0-9]{8,16}$`, hex `#rrggbb` validados e `src` `/media/site/<sha256>.<ext>` validados.
 *   Nenhum texto vindo do documento é copiado para a saída; o que não casa é **descartado** (sem
 *   erro, sem declaração), nunca escapado.
 * - **A folha de nós não depende do tema**: `generateNodeCss` não recebe o tema; todo token vira
 *   `var(--nx-…)` (definida só na folha do tema) e só `{ hex }` vira cor literal.
 * - **Determinística**: mesma entrada, mesmos bytes (permite o hash no nome servido).
 * - **Limites**: folha de nós ≤ 128 KiB; folha do tema ≤ 4 KiB. Acima disso o gerador para com
 *   `StylesheetLimitError` (o chamador registra o erro; não acontece com documentos válidos).
 * - **Cor automática do texto**: a mesma regra de style/contrast.ts (`ownBackground`,
 *   `autoTextColor`), para que a página exibida seja a que o contraste verificou.
 *
 * Só servidor e editor: o site público usa as folhas servidas (bundle.test.ts).
 */

/** Versão do gerador: entra na chave do cache e no hash das folhas servidas (research R4). */
export const GENERATOR_VERSION = 1;

/** Limites duros de tamanho da saída, em bytes (a saída é só ASCII). */
export const NODE_CSS_MAX_BYTES = 128 * 1024;
export const THEME_CSS_MAX_BYTES = 4 * 1024;

/** A folha passaria do limite: o gerador para (research R4: "o gerador para e registra erro"). */
export class StylesheetLimitError extends Error {
  readonly sheet: "nodes" | "theme";
  readonly limit: number;
  constructor(sheet: "nodes" | "theme", limit: number) {
    super(
      sheet === "nodes"
        ? `A folha de estilo dos blocos passou do limite de ${limit} bytes.`
        : `A folha de estilo do tema passou do limite de ${limit} bytes.`,
    );
    this.name = "StylesheetLimitError";
    this.sheet = sheet;
    this.limit = limit;
  }
}

const NODE_ID = /^[a-z0-9]{8,16}$/;
const DISPLAY_SCOPES: readonly DisplayScope[] = ["page", "header", "footer"];

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Valor próprio de `key` (nunca vindo do protótipo). */
function own(o: unknown, key: string): unknown {
  return isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined;
}

function ownObj(o: unknown, key: string): Obj | undefined {
  const v = own(o, key);
  return isObject(v) ? v : undefined;
}

/**
 * Cor de texto ou de borda (mesma leitura de `resolveColor` do contraste): token conhecido →
 * `var(--nx-c-<token>)`; senão hex `#rrggbb` → literal; senão `null`.
 */
function colorValue(c: unknown): string | null {
  if (!isObject(c)) return null;
  const token = own(c, "token");
  if (isColorToken(token)) return colorVar(token);
  const hex = own(c, "hex");
  if (typeof hex === "string" && HEX_COLOR.test(hex)) return hex;
  return null;
}

/**
 * Cor de fundo (mesma leitura de `ownBackground` do contraste): exatamente uma chave, token
 * conhecido ou hex `#rrggbb`.
 */
function backgroundColorValue(c: unknown): string | null {
  if (!isObject(c) || Object.keys(c).length !== 1) return null;
  return colorValue(c);
}

/** Véu de imagem de fundo: `var(--nx-veil-<token>-<o>)` ou `rgb(R G B / A)` com hex validado. */
function veilValueOf(overlay: Obj): string | null {
  const opacity = own(overlay, "opacity");
  const color = own(overlay, "color");
  if (!isOverlayOpacity(opacity) || !isObject(color) || Object.keys(color).length !== 1) return null;
  const token = own(color, "token");
  if (isColorToken(token)) return veilVar(token, opacity);
  return rgbVeil(own(color, "hex"), opacity);
}

function rgbVeil(hex: unknown, opacity: OverlayOpacity): string | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  return `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${OVERLAY_ALPHA[opacity]})`;
}

/** Cor automática do texto sobre o fundo próprio do nó (forma simbólica, sem resolver o tema). */
function autoTextValue(bg: OwnBackground): string {
  if (bg.kind === "image") return colorVar("text");
  const auto = autoTextColor(bg.color);
  return "on" in auto ? onColorVar(auto.on) : colorVar("text");
}

/** Declarações de fundo; `[]` quando nada é válido. Imagem com véu inválido é descartada inteira. */
function backgroundDecls(style: Obj | undefined): string[] {
  const out: string[] = [];
  const bg = ownObj(style, "bg");
  const color = backgroundColorValue(own(bg, "color"));
  if (color) out.push(`background-color:${color}`);
  const image = ownObj(bg, "image");
  if (!image) return out;
  const src = own(ownObj(image, "image"), "src");
  if (typeof src !== "string" || !MEDIA_SRC.test(src)) return out;
  let layer = `url("${src}")`;
  if (own(image, "overlay") !== undefined) {
    const overlay = ownObj(image, "overlay");
    const veil = overlay ? veilValueOf(overlay) : null;
    // Sem o véu pedido o texto por cima ficaria sem o contraste verificado: descarta a imagem.
    if (!veil) return out;
    layer = `linear-gradient(${veil}, ${veil}), ${layer}`;
  }
  out.push(`background-image:${layer}`);
  const fit = own(image, "fit");
  if (isBgFit(fit)) out.push(`background-size:${fit}`);
  const position = own(image, "position");
  if (isBgPosition(position)) out.push(`background-position:${position}`);
  out.push("background-repeat:no-repeat");
  return out;
}

/** Declarações de caixa (espaçamento, borda, cantos e sombra). */
function boxDecls(style: Obj | undefined): string[] {
  const out: string[] = [];
  const padding = ownObj(style, "padding");
  const py = own(padding, "y");
  if (isSpace(py)) out.push(`padding-block:${spaceVar(py)}`);
  const px = own(padding, "x");
  if (isSpace(px)) out.push(`padding-inline:${spaceVar(px)}`);
  const margin = ownObj(style, "margin");
  const mt = own(margin, "top");
  if (isSpace(mt)) out.push(`margin-block-start:${spaceVar(mt)}`);
  const mb = own(margin, "bottom");
  if (isSpace(mb)) out.push(`margin-block-end:${spaceVar(mb)}`);
  const border = ownObj(style, "border");
  const bw = own(border, "width");
  const bc = colorValue(own(border, "color"));
  // Borda só completa (largura e cor válidas); metade de uma borda é descartada.
  if (isBorderWidth(bw) && bc)
    out.push(`border-width:${borderWidthValue(bw)}`, "border-style:solid", `border-color:${bc}`);
  const radius = own(style, "radius");
  if (isRadius(radius)) out.push(`border-radius:${radiusVar(radius)}`);
  const shadow = own(style, "shadow");
  if (isShadow(shadow)) out.push(`box-shadow:${shadowValue(shadow)}`);
  return out;
}

type Frame = { node: unknown; explicit: string | null };

/** Regras de um bloco `@container` agrupadas por condição. */
type Blocks = Record<ContainerCondition, string[]>;

class Sink {
  private size = 0;
  private readonly limit: number;
  private readonly sheet: "nodes" | "theme";
  constructor(limit: number, sheet: "nodes" | "theme") {
    this.limit = limit;
    this.sheet = sheet;
  }
  add(text: string): string {
    this.size += text.length;
    if (this.size > this.limit) throw new StylesheetLimitError(this.sheet, this.limit);
    return text;
  }
}

/**
 * Folha de nós de um documento resolvido (contracts/blocks.md, "Geração das folhas de estilo").
 * `scope` é o escopo de exibição (`"section"` é gerado como `"page"`). Entrada que não é um
 * documento, ou escopo desconhecido, gera folha vazia.
 */
export function generateNodeCss(doc: unknown, scope: DisplayScope | "section" = "page"): string {
  if (scope !== "page" && scope !== "header" && scope !== "footer" && scope !== "section") return "";
  const shown = displayScope(scope);
  if (!DISPLAY_SCOPES.includes(shown)) return "";
  const nodes = own(doc, "nodes");
  if (!Array.isArray(nodes)) return "";

  const sink = new Sink(NODE_CSS_MAX_BYTES, "nodes");
  const base: string[] = [];
  const blocks: Blocks = { belowDesktop: [], desktop: [], tablet: [], mobile: [] };
  // Tamanho do invólucro de cada bloco `@container`, contado quando o bloco ganha a 1ª regra.
  const opened = new Set<ContainerCondition>();
  const pushBlock = (cond: ContainerCondition, text: string) => {
    if (!opened.has(cond)) {
      opened.add(cond);
      sink.add(`@container nx (${CONTAINER_CONDITIONS[cond]}){}`);
    }
    blocks[cond].push(sink.add(text));
  };

  const seen = new WeakSet<object>();
  // Pilha explícita (sem recursão): documentos hostis muito fundos não estouram a pilha.
  const stack: Frame[] = [];
  for (let i = nodes.length - 1; i >= 0; i--) stack.push({ node: nodes[i], explicit: null });

  while (stack.length > 0) {
    const { node, explicit: inherited } = stack.pop() as Frame;
    if (!isObject(node) || seen.has(node)) continue;
    seen.add(node);
    const def = nodeDef(own(node, "type"));
    if (!def) continue; // tipo desconhecido: o renderizador ignora o nó e os filhos

    const rawId = own(node, "id");
    const id = typeof rawId === "string" && NODE_ID.test(rawId) ? rawId : null;
    // Id fora do padrão: sem regra, e o estilo do nó não vale (nem para a cor herdada).
    const style = id ? ownObj(node, "style") : undefined;
    const props = ownObj(node, "props") ?? {};

    let explicit = inherited;
    let childExplicit = inherited;
    const decls: string[] = [];

    if (id) {
      const type = own(node, "type");
      if (type === "Section") decls.push(...sectionBaseDecls(props));
      if (type === "Grid") decls.push(...gridBaseDecls(props));
      decls.push(...backgroundDecls(style));

      let bg: OwnBackground | null = null;
      try {
        bg = ownBackground({ type, props, style }, def);
      } catch {
        bg = null;
      }
      if (bg?.kind === "color" && bg.component) explicit = null;
      const text = ownObj(style, "text");
      const textColor = colorValue(own(text, "color"));
      if (textColor) decls.push(`color:${textColor}`);
      else if (bg && !(bg.kind === "color" && bg.component))
        decls.push(`color:${explicit ?? autoTextValue(bg)}`);
      childExplicit = textColor ?? explicit;
      const size = own(text, "size");
      if (isTextSize(size)) decls.push(`font-size:${textSizeVar(size)}`);
      const align = own(text, "align");
      if (isTextAlign(align)) decls.push(`text-align:${align}`);
      decls.push(...boxDecls(style));

      const selector = `.nx-s-${shown} .nx-n-${id}`;
      if (decls.length > 0) base.push(sink.add(`${selector}{${decls.join(";")}}`));

      const responsive: Partial<Record<ContainerCondition, string[]>> = {};
      const childRules: Partial<Record<ContainerCondition, string[]>> = {};
      const addDecl = (cond: ContainerCondition, decl: string) => {
        responsive[cond] ??= [];
        responsive[cond].push(decl);
      };
      if (type === "Section") sectionResponsive(props, selector, addDecl, childRules);
      if (type === "Grid") gridResponsive(props, addDecl);
      for (const [cond, decl] of hideDecls(ownObj(node, "responsive"))) addDecl(cond, decl);

      for (const cond of CONTAINER_ORDER) {
        const list = responsive[cond];
        if (list && list.length > 0) pushBlock(cond, `${selector}{${list.join(";")}}`);
        for (const rule of childRules[cond] ?? []) pushBlock(cond, rule);
      }
    }

    const children = own(node, "children");
    if (Array.isArray(children))
      for (let i = children.length - 1; i >= 0; i--)
        stack.push({ node: children[i], explicit: childExplicit });
  }

  let out = base.join("");
  for (const cond of CONTAINER_ORDER)
    if (blocks[cond].length > 0)
      out += `@container nx (${CONTAINER_CONDITIONS[cond]}){${blocks[cond].join("")}}`;
  return out;
}

function sectionBaseDecls(props: Obj): string[] {
  const out: string[] = [];
  const layout = own(props, "layout");
  if (isSectionLayout(layout)) out.push(`grid-template-columns:${SECTION_GRID[layout]}`);
  const gap = own(props, "gap");
  if (isSpace(gap)) out.push(`gap:${spaceVar(gap)}`);
  return out;
}

/**
 * Empilhamento das colunas (`stackOn`) e ordem no empilhamento (`mobileOrder`). `"never"` com 3 ou
 * 4 colunas, ou valor desconhecido, vale o padrão `"mobile"`. `mobileOrder` que não é permutação
 * das colunas é descartado.
 */
function sectionResponsive(
  props: Obj,
  selector: string,
  addDecl: (cond: ContainerCondition, decl: string) => void,
  childRules: Partial<Record<ContainerCondition, string[]>>,
): void {
  const layout = own(props, "layout");
  if (!isSectionLayout(layout)) return;
  const n = layoutColumns(layout);
  if (n < 2) return;
  const rawStack = own(props, "stackOn");
  let stackOn = isStackOn(rawStack) ? rawStack : "mobile";
  if (stackOn === "never" && n > 2) stackOn = "mobile";
  if (stackOn === "never") return;
  const cond: ContainerCondition = stackOn === "tablet" ? "belowDesktop" : "mobile";
  addDecl(cond, `grid-template-columns:${STACKED_GRID}`);
  const order = own(props, "mobileOrder");
  if (!Array.isArray(order) || !isPermutation(order, n)) return;
  const rules: string[] = [];
  for (let col = 0; col < n; col++) {
    const position = order.indexOf(col);
    rules.push(`${selector} > .nx-col:nth-child(${col + 1}){order:${position}}`);
  }
  childRules[cond] = rules;
}

const intIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

function gridBaseDecls(props: Obj): string[] {
  const out: string[] = [];
  const desktop = own(ownObj(props, "columns"), "desktop");
  if (intIn(desktop, 1, 4)) out.push(`grid-template-columns:${GRID_COLUMNS[desktop]}`);
  const gap = own(props, "gap");
  if (isSpace(gap)) out.push(`gap:${spaceVar(gap)}`);
  return out;
}

function gridResponsive(props: Obj, addDecl: (cond: ContainerCondition, decl: string) => void): void {
  const columns = ownObj(props, "columns");
  const tablet = own(columns, "tablet");
  if (intIn(tablet, 1, 3)) addDecl("tablet", `grid-template-columns:${GRID_COLUMNS[tablet]}`);
  const mobile = own(columns, "mobile");
  if (intIn(mobile, 1, 2)) addDecl("mobile", `grid-template-columns:${GRID_COLUMNS[mobile]}`);
}

/** `responsive.hide`: `display:none` por tamanho de tela; ocultar nos três é inválido e descartado. */
function hideDecls(responsive: Obj | undefined): Array<[ContainerCondition, string]> {
  const hide = ownObj(responsive, "hide");
  if (!hide) return [];
  const sizes = (["desktop", "tablet", "mobile"] as const).filter((s) => own(hide, s) === true);
  if (sizes.length === 3) return [];
  return sizes.map((s) => [s, "display:none"]);
}

// ------------------------------------------------------------------ folha do tema

function themeColor(colors: Obj | undefined, key: ThemeColorKey): string {
  const v = own(colors, key);
  // Cor inválida volta à da semente: a folha continua completa e com valores validados.
  return typeof v === "string" && HEX_COLOR.test(v) ? v : THEME_SEED.colors[key];
}

function pick<T extends string>(list: readonly T[], v: unknown, fallback: T): T {
  return typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

/**
 * Folha do tema (contracts/blocks.md, "Tema" e "Geração das folhas de estilo"): todas as
 * variáveis em `.nx-site` (não em `:root`), para o canvas e a prévia poderem usar um tema em
 * rascunho sem afetar o painel. O tema é revalidado: valor fora das tabelas volta ao da semente.
 */
export function generateThemeCss(theme: ThemeDoc): string;
export function generateThemeCss(theme: unknown): string;
export function generateThemeCss(theme: unknown): string {
  const colorsIn = ownObj(theme, "colors");
  const palette = {} as Record<ColorToken, string>;
  for (const key of THEME_COLOR_KEYS) palette[key] = themeColor(colorsIn, key);
  palette.white = FIXED_COLORS.white;
  palette.black = FIXED_COLORS.black;

  const font = pick(
    Object.keys(THEME_FONTS) as Array<keyof typeof THEME_FONTS>,
    own(theme, "font"),
    THEME_SEED.font,
  );
  const radius = pick(THEME_RADII, own(theme, "radius"), THEME_SEED.radius);
  const spacing = pick(THEME_SPACINGS, own(theme, "spacing"), THEME_SEED.spacing);

  const vars: string[] = [];
  for (const t of COLOR_TOKENS) vars.push(`--nx-c-${t}:${palette[t]}`);
  for (const t of COLOR_TOKENS) vars.push(`--nx-on-${t}:${onColorOf(t, palette)}`);
  for (const t of COLOR_TOKENS)
    for (const o of OVERLAY_OPACITIES) {
      const v = rgbVeil(palette[t], o);
      if (v) vars.push(`--nx-veil-${t}-${o}:${v}`);
    }
  vars.push(`--nx-font:${THEME_FONTS[font]}`);
  const spaceFactor = SPACING_FACTOR[spacing];
  for (const s of SPACES) vars.push(`--nx-space-${s}:${rem(Number(s) * SPACE_UNIT_REM * spaceFactor)}`);
  const radiusFactor = RADIUS_FACTOR[radius];
  for (const r of RADII)
    vars.push(`--nx-radius-${r}:${r === "full" ? RADIUS_FULL : rem(RADIUS_BASE_REM[r] * radiusFactor)}`);
  for (const s of ["sm", "md", "lg"] as const) vars.push(`--nx-shadow-${s}:${SHADOW_VALUES[s]}`);
  for (const s of TEXT_SIZES) vars.push(`--nx-text-${s}:${TEXT_SIZE_REM[s]}`);

  const out = `.nx-site{${vars.join(";")}}`;
  new Sink(THEME_CSS_MAX_BYTES, "theme").add(out);
  return out;
}
