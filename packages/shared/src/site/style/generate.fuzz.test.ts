import { describe, expect, it } from "vitest";
import { NODE_TYPES } from "../nodes/index.ts";
import { generateNodeCss, generateThemeCss, NODE_CSS_MAX_BYTES, THEME_CSS_MAX_BYTES } from "./generate.ts";
import { GRID_COLUMNS, SECTION_GRID, STACKED_GRID } from "./tokens.ts";

// T029: fuzz do gerador das folhas de estilo (FR-010e; quickstart 38; research R4;
// contracts/blocks.md, "Geração das folhas de estilo"). 20.000 documentos aleatórios e hostis,
// com semente fixa, e toda saída conferida contra a gramática fechada do contrato. A gramática
// abaixo é escrita a partir do contrato (não reaproveita o texto do gerador), salvo as tabelas
// fixas de `grid-template-columns`, que o contrato remete às tabelas dos layouts.

const DOCS = 20_000;
const THEMES = 2_000;
const SEED = 0x5eed_2029;

// ------------------------------------------------------------------ PRNG determinístico

/** mulberry32: mesmo resultado em qualquer máquina para a mesma semente. */
function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const chance = (p: number) => next() < p;
  const pick = <T>(list: readonly T[]): T => list[int(list.length)] as T;
  return { next, int, chance, pick };
}
type Rng = ReturnType<typeof prng>;

// ------------------------------------------------------------------ material hostil

const HEX_DIGITS = "0123456789abcdef";
const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

const HOSTILE_STRINGS = [
  ";",
  "}",
  "{",
  "};",
  "@import url(//evil)",
  "@import 'x.css'",
  "url(//evil)",
  'url("//evil.example/x.png")',
  "expression(alert(1))",
  "\\",
  "\\3b",
  "\\7d",
  "/*",
  "*/",
  "/**/",
  "<",
  "</style><script>alert(1)</script>",
  "<!--",
  "javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "#000;}body{background:url(//evil)}",
  "#fff",
  "#FFF",
  "#ffffffff",
  "#12345678",
  "#ABCDEF",
  "#abcde",
  "#abcdeg",
  " #abcdef",
  "#abcdef ",
  "#abcdef\n",
  "red",
  "x",
  "",
  " ",
  "\n",
  "\u0000",
  " ",
  "é",
  "var(--x)",
  "var(--nx-c-primary);x:y",
  "1fr;display:none",
  "md;}",
  "4 ",
  "none!important",
  "inherit",
  "@container",
  "@media all{",
  "-->",
  "null",
  "undefined",
  "NaN",
];

const HOSTILE_NUMBERS = [Number.NaN, Number.POSITIVE_INFINITY, -1, 0.5, 1.5, 61, 74.9, 1e21, -0, 99];

/** Valor qualquer, hostil: texto, número, nulo, lista, objeto, booleano. */
function hostile(r: Rng, depth = 0): unknown {
  switch (r.int(9)) {
    case 0:
    case 1:
    case 2:
      return r.pick(HOSTILE_STRINGS);
    case 3:
      return r.pick(HOSTILE_NUMBERS);
    case 4:
      return r.pick([null, undefined, true, false]);
    case 5:
      return depth > 1 ? [] : [hostile(r, depth + 1), hostile(r, depth + 1)];
    case 6:
      return depth > 1 ? {} : { [r.pick(HOSTILE_STRINGS)]: hostile(r, depth + 1) };
    case 7:
      // valor válido "contaminado" no fim
      return `${r.pick(["md", "4", "primary", "#abcdef", "cover", "center"])}${r.pick(HOSTILE_STRINGS)}`;
    default:
      return r.pick(HOSTILE_STRINGS) + r.pick(HOSTILE_STRINGS);
  }
}

/** Com probabilidade `p`, um valor da lista válida; senão, um valor hostil. */
function maybe<T>(r: Rng, valid: readonly T[], p = 0.6): unknown {
  return r.chance(p) ? r.pick(valid) : hostile(r);
}

const COLOR_TOKENS = ["primary", "secondary", "accent", "surface", "surface-alt", "text", "white", "black"];
const SPACES = ["0", "1", "2", "3", "4", "6", "8", "12"];
const TEXT_SIZES = ["sm", "base", "lg", "xl", "2xl", "3xl"];
const TEXT_ALIGNS = ["start", "center", "end"];
const RADII = ["none", "sm", "md", "lg", "xl", "full"];
const SHADOWS = ["none", "sm", "md", "lg"];
const BORDER_WIDTHS = ["1", "2", "4"];
const BG_FITS = ["cover", "contain"];
const BG_POSITIONS = ["center", "top", "bottom"];
const OPACITIES = [60, 75, 90];
const LAYOUTS = ["1", "1-1", "1-2", "2-1", "1-3", "3-1", "1-1-1", "1-2-1", "1-1-1-1"];
const STACK_ON = ["mobile", "tablet", "never"];

function randomHex(r: Rng, digits = 6): string {
  let s = "#";
  for (let i = 0; i < digits; i++) s += HEX_DIGITS[r.int(16)];
  return s;
}

function color(r: Rng): unknown {
  switch (r.int(7)) {
    case 0:
    case 1:
      return { token: maybe(r, COLOR_TOKENS, 0.8) };
    case 2:
    case 3:
      return { hex: r.chance(0.6) ? randomHex(r) : r.pick([randomHex(r, 3), randomHex(r, 8), hostile(r)]) };
    case 4:
      // duas chaves (fundo inválido; texto lê o token)
      return { token: r.pick(COLOR_TOKENS), hex: r.pick([randomHex(r), hostile(r)]) };
    case 5:
      return JSON.parse(`{"__proto__":{"token":"primary","hex":"#123456"}}`);
    default:
      return hostile(r);
  }
}

function sha(r: Rng): string {
  let s = "";
  for (let i = 0; i < 64; i++) s += HEX_DIGITS[r.int(16)];
  return s;
}

function imageSrc(r: Rng): unknown {
  const h = sha(r);
  if (r.chance(0.5)) return `/media/site/${h}.${r.pick(["png", "jpg", "webp"])}`;
  return r.pick([
    `https://evil.example/${h}.png`,
    `//evil.example/${h}.png`,
    `http://intranet.local/media/site/${h}.png`,
    `/media/site/${h}.svg`,
    `/media/site/${h}.png?x=1`,
    `/media/site/${h.toUpperCase()}.png`,
    `/media/site/${h.slice(1)}.png`,
    `/media/site/../../etc/${h}.png`,
    `/media/site/${h}.png") ; x:url("//evil`,
    `/media/site/${h}.png\n`,
    "javascript:alert(1)",
    `data:image/svg+xml,<svg onload=alert(1)>`,
    hostile(r),
  ]);
}

function bgImage(r: Rng): unknown {
  if (r.chance(0.1)) return hostile(r);
  const out: Record<string, unknown> = {
    image: r.chance(0.9) ? { id: r.int(50), src: imageSrc(r), width: 800, height: 600 } : hostile(r),
  };
  if (r.chance(0.7)) out.fit = maybe(r, BG_FITS);
  if (r.chance(0.7)) out.position = maybe(r, BG_POSITIONS);
  if (r.chance(0.6))
    out.overlay = r.chance(0.8)
      ? {
          color: color(r),
          opacity: r.chance(0.7) ? r.pick(OPACITIES) : r.pick([...HOSTILE_NUMBERS, "60", hostile(r)]),
        }
      : hostile(r);
  return out;
}

function style(r: Rng): unknown {
  if (r.chance(0.08)) return hostile(r);
  if (r.chance(0.03)) return JSON.parse(`{"__proto__":{"radius":"md","shadow":"lg"}}`);
  if (r.chance(0.03)) return Object.create({ radius: "md", text: { size: "xl" } });
  const s: Record<string, unknown> = {};
  if (r.chance(0.5)) {
    const bg: Record<string, unknown> = {};
    if (r.chance(0.7)) bg.color = color(r);
    if (r.chance(0.4)) bg.image = bgImage(r);
    s.bg = r.chance(0.9) ? bg : hostile(r);
  }
  if (r.chance(0.5)) {
    const text: Record<string, unknown> = {};
    if (r.chance(0.6)) text.color = color(r);
    if (r.chance(0.5)) text.size = maybe(r, TEXT_SIZES);
    if (r.chance(0.5)) text.align = maybe(r, TEXT_ALIGNS);
    s.text = text;
  }
  if (r.chance(0.4)) s.padding = { y: maybe(r, SPACES), x: maybe(r, SPACES) };
  if (r.chance(0.4)) s.margin = { top: maybe(r, SPACES), bottom: maybe(r, SPACES) };
  if (r.chance(0.3)) s.border = { width: maybe(r, BORDER_WIDTHS), color: color(r) };
  if (r.chance(0.4)) s.radius = maybe(r, RADII);
  if (r.chance(0.4)) s.shadow = maybe(r, SHADOWS);
  // propriedades fora da tabela (devem ser descartadas)
  if (r.chance(0.2))
    s[r.pick(["position", "z-index", "behavior", "content", "font-family", "__proto__"])] = hostile(r);
  return s;
}

function permutation(r: Rng, n: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = r.int(i + 1);
    [a[i], a[j]] = [a[j] as number, a[i] as number];
  }
  return a;
}

function sectionProps(r: Rng): unknown {
  const layout = maybe(r, LAYOUTS, 0.8);
  const n = typeof layout === "string" && LAYOUTS.includes(layout) ? layout.split("-").length : 2;
  const p: Record<string, unknown> = { layout, width: maybe(r, ["contained", "full"]) };
  if (r.chance(0.6)) p.gap = maybe(r, SPACES);
  if (r.chance(0.6)) p.stackOn = maybe(r, STACK_ON, 0.8);
  if (r.chance(0.5))
    p.mobileOrder = r.chance(0.6)
      ? permutation(r, n)
      : r.pick([[0, 0], [1, 2, 3, 4], [-1, 0], ["0", "1"], [0.5, 1], [0, 1, 2, 3, 4], hostile(r)]);
  return p;
}

function gridProps(r: Rng): unknown {
  const n = () => (r.chance(0.6) ? 1 + r.int(4) : r.pick([...HOSTILE_NUMBERS, "2", 5, 0, hostile(r)]));
  return {
    columns: r.chance(0.9) ? { desktop: n(), tablet: n(), mobile: n() } : hostile(r),
    gap: maybe(r, SPACES),
  };
}

function props(r: Rng, type: unknown): unknown {
  if (r.chance(0.05)) return hostile(r);
  if (type === "Section") return sectionProps(r);
  if (type === "Grid") return gridProps(r);
  if (type === "Button")
    return { label: "x", variant: maybe(r, ["primary", "secondary", "accent", "ghost"], 0.7) };
  return {};
}

function validId(r: Rng): string {
  const len = 8 + r.int(9);
  let s = "";
  for (let i = 0; i < len; i++) s += ID_CHARS[r.int(ID_CHARS.length)];
  return s;
}

function nodeId(r: Rng, ids: Set<string>): unknown {
  if (r.chance(0.8)) {
    const id = validId(r);
    ids.add(id);
    return id;
  }
  const id = r.pick([
    "a b",
    "abc",
    "ABCDEFGH",
    "abcdefgh;",
    "aaaaaaaa}",
    "aaaaaaaa{color:red}",
    "abcdefghijklmnopq",
    "aaaaaaaa\n",
    " aaaaaaaa",
    "aaaa-aaaa",
    "__proto__",
    "constructor",
    "ééééééééé",
    12345678,
    hostile(r),
  ]);
  // "constructor" (11 letras minúsculas) casa o padrão de id: é um id válido, não um ataque.
  if (typeof id === "string" && /^[a-z0-9]{8,16}$/.test(id)) ids.add(id);
  return id;
}

function node(r: Rng, depth: number, ids: Set<string>, budget: { left: number }): unknown {
  budget.left--;
  if (r.chance(0.03)) return hostile(r);
  const type = r.chance(0.9)
    ? r.pick(NODE_TYPES)
    : r.pick(["Script", "Style", "__proto__", "constructor", "section", "", hostile(r)]);
  const n: Record<string, unknown> = { id: nodeId(r, ids), type, props: props(r, type) };
  if (r.chance(0.7)) n.style = style(r);
  if (r.chance(0.2))
    n.responsive = r.chance(0.85)
      ? { hide: { desktop: r.chance(0.4), tablet: r.chance(0.4), mobile: r.pick([true, false, "true", 1]) } }
      : hostile(r);
  if ((type === "Section" || type === "Column" || type === "Grid" || r.chance(0.05)) && depth < 4) {
    const children: unknown[] = [];
    const count = r.int(4);
    for (let i = 0; i < count && budget.left > 0; i++) children.push(node(r, depth + 1, ids, budget));
    n.children = r.chance(0.95) ? children : hostile(r);
  }
  return n;
}

function randomDoc(r: Rng, ids: Set<string>): unknown {
  if (r.chance(0.01)) return hostile(r);
  const budget = { left: 40 };
  const nodes: unknown[] = [];
  const count = 1 + r.int(5);
  for (let i = 0; i < count && budget.left > 0; i++) nodes.push(node(r, 0, ids, budget));
  // ciclo: um nó que se contém (o gerador não pode entrar em laço)
  if (r.chance(0.01)) {
    const first = nodes[0] as Record<string, unknown> | undefined;
    if (first && typeof first === "object" && Array.isArray(first.children)) first.children.push(first);
  }
  // o mesmo nó repetido (ids duplicados)
  if (r.chance(0.02) && nodes.length > 0) nodes.push(nodes[0]);
  return { format: 1, scope: r.pick(["page", "header", "footer", "section", hostile(r)]), types: {}, nodes };
}

function randomTheme(r: Rng): unknown {
  if (r.chance(0.05)) return hostile(r);
  const colors: Record<string, unknown> = {};
  for (const k of ["primary", "secondary", "accent", "surface", "surface-alt", "text"])
    if (r.chance(0.9))
      colors[k] = r.chance(0.6) ? randomHex(r) : r.pick([randomHex(r, 3), randomHex(r, 8), hostile(r)]);
  return {
    v: r.chance(0.9) ? 1 : hostile(r),
    colors: r.chance(0.95) ? colors : hostile(r),
    font: maybe(r, ["inter", "system"]),
    radius: maybe(r, ["none", "small", "medium", "large"]),
    spacing: maybe(r, ["compact", "normal", "relaxed"]),
  };
}

// ------------------------------------------------------------------ gramática fechada (contrato)

const TOKEN = "(?:primary|secondary|accent|surface|surface-alt|text|white|black)";
const BYTE = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])";
const RGB_VEIL = `rgb\\(${BYTE} ${BYTE} ${BYTE} / (?:0\\.6|0\\.75|0\\.9)\\)`;
const VEIL = `(?:var\\(--nx-veil-${TOKEN}-(?:60|75|90)\\)|${RGB_VEIL})`;
const COLOR = new RegExp(`^(?:var\\(--nx-(?:c|on)-${TOKEN}\\)|#[0-9a-f]{6})$`);
const BG_IMAGE = new RegExp(
  `^(?:linear-gradient\\(${VEIL}, ${VEIL}\\), )?url\\("/media/site/[0-9a-f]{64}\\.(?:png|jpg|webp)"\\)$`,
);
const SPACE = /^var\(--nx-space-(?:0|1|2|3|4|6|8|12)\)$/;
const GRID_VALUES = new Set<string>([
  ...Object.values(SECTION_GRID),
  ...Object.values(GRID_COLUMNS),
  STACKED_GRID,
]);

/** Valores permitidos por propriedade (contracts/blocks.md, tabela "Propriedades permitidas"). */
const PROPERTIES: Record<string, (v: string) => boolean> = {
  "background-color": (v) => COLOR.test(v),
  color: (v) => COLOR.test(v),
  "border-color": (v) => COLOR.test(v),
  "background-image": (v) => BG_IMAGE.test(v),
  "background-size": (v) => v === "cover" || v === "contain",
  "background-position": (v) => v === "center" || v === "top" || v === "bottom",
  "background-repeat": (v) => v === "no-repeat",
  "padding-block": (v) => SPACE.test(v),
  "padding-inline": (v) => SPACE.test(v),
  "margin-block-start": (v) => SPACE.test(v),
  "margin-block-end": (v) => SPACE.test(v),
  gap: (v) => SPACE.test(v),
  "border-width": (v) => v === "1px" || v === "2px" || v === "4px",
  "border-style": (v) => v === "solid",
  "border-radius": (v) => /^var\(--nx-radius-(?:none|sm|md|lg|xl|full)\)$/.test(v),
  "box-shadow": (v) => v === "none" || /^var\(--nx-shadow-(?:sm|md|lg)\)$/.test(v),
  "font-size": (v) => /^var\(--nx-text-(?:sm|base|lg|xl|2xl|3xl)\)$/.test(v),
  "text-align": (v) => v === "start" || v === "center" || v === "end",
  display: (v) => v === "none",
  "grid-template-columns": (v) => GRID_VALUES.has(v) && /^[a-z0-9(),. ]+$/.test(v),
  order: (v) => /^[0-3]$/.test(v),
};

const CONDITIONS = new Set([
  "max-width: 639.98px",
  "min-width: 640px) and (max-width: 1023.98px",
  "min-width: 1024px",
  "max-width: 1023.98px",
]);

const RULE =
  /^\.nx-s-(page|header|footer) \.nx-n-([a-z0-9]{8,16})( > \.nx-col:nth-child\([1-4]\))?\{([^{}]+)\}/;
const CONTAINER_OPEN = /^@container nx \(([^{}]*)\)\{/;

type Ctx = { scope: string; ids: Set<string> };

/** Confere uma regra; devolve o resto do texto. Lança com o trecho fora da gramática. */
function checkRule(rest: string, inContainer: boolean, ctx: Ctx): string {
  const m = RULE.exec(rest);
  if (!m) throw new Error(`regra fora da gramática: ${JSON.stringify(rest.slice(0, 120))}`);
  const [whole, scope, id, child, body] = m as unknown as [
    string,
    string,
    string,
    string | undefined,
    string,
  ];
  if (scope !== ctx.scope) throw new Error(`escopo ${scope} numa folha de ${ctx.scope}`);
  if (!ctx.ids.has(id)) throw new Error(`id que não veio de um nó válido: ${id}`);
  if (child && !inContainer) throw new Error(`regra de filho fora de @container: ${whole}`);
  for (const decl of body.split(";")) {
    const colon = decl.indexOf(":");
    if (colon <= 0) throw new Error(`declaração sem propriedade: ${JSON.stringify(decl)}`);
    const prop = decl.slice(0, colon);
    const value = decl.slice(colon + 1);
    const ok = Object.hasOwn(PROPERTIES, prop) ? PROPERTIES[prop] : undefined;
    if (!ok) throw new Error(`propriedade fora da tabela: ${JSON.stringify(prop)}`);
    if (!ok(value)) throw new Error(`valor fora da tabela: ${prop}:${JSON.stringify(value)}`);
    if (prop === "display" && !inContainer) throw new Error("display fora de @container");
    if (prop === "order" && !child) throw new Error("order fora de regra de coluna");
    if (child && prop !== "order") throw new Error(`regra de coluna com ${prop}`);
  }
  return rest.slice(whole.length);
}

/** Confere a folha de nós inteira contra `folha-de-nós`. */
function checkNodeSheet(css: string, ctx: Ctx): void {
  let rest = css;
  while (rest.length > 0) {
    const open = CONTAINER_OPEN.exec(rest);
    if (open) {
      if (!CONDITIONS.has(open[1] as string)) throw new Error(`condição fora da tabela: ${open[1]}`);
      rest = rest.slice(open[0].length);
      if (rest.startsWith("}")) throw new Error("bloco @container vazio");
      while (!rest.startsWith("}")) {
        if (rest.length === 0) throw new Error("bloco @container sem fechamento");
        rest = checkRule(rest, true, ctx);
      }
      rest = rest.slice(1);
      continue;
    }
    rest = checkRule(rest, false, ctx);
  }
}

const REM = "(?:0|[0-9]+(?:\\.[0-9]{1,4})?)rem";
const THEME_VARS: Array<[RegExp, (v: string) => boolean]> = [
  [new RegExp(`^--nx-(?:c|on)-${TOKEN}$`), (v) => /^#[0-9a-f]{6}$/.test(v)],
  [new RegExp(`^--nx-veil-${TOKEN}-(?:60|75|90)$`), (v) => new RegExp(`^${RGB_VEIL}$`).test(v)],
  [
    /^--nx-font$/,
    (v) =>
      v === '"Inter Variable", "Segoe UI", system-ui, sans-serif' ||
      v === 'system-ui, "Segoe UI", Roboto, sans-serif',
  ],
  [/^--nx-space-(?:0|1|2|3|4|6|8|12)$/, (v) => new RegExp(`^${REM}$`).test(v)],
  [/^--nx-radius-(?:none|sm|md|lg|xl|full)$/, (v) => new RegExp(`^${REM}$`).test(v) || v === "9999px"],
  [/^--nx-shadow-(?:sm|md|lg)$/, (v) => /^0 [0-9]+px [0-9]+px rgb\(0 0 0 \/ 0\.[0-9]+\)$/.test(v)],
  [/^--nx-text-(?:sm|base|lg|xl|2xl|3xl)$/, (v) => new RegExp(`^${REM}$`).test(v)],
];
/** 8 c + 8 on + 24 véus + fonte + 8 espaços + 6 cantos + 3 sombras + 6 textos. */
const THEME_VAR_COUNT = 8 + 8 + 24 + 1 + 8 + 6 + 3 + 6;

/** Confere a folha do tema contra `folha-do-tema`. */
function checkThemeSheet(css: string): void {
  const m = /^\.nx-site\{([^{}]+)\}$/.exec(css);
  if (!m) throw new Error(`folha do tema fora da gramática: ${JSON.stringify(css.slice(0, 120))}`);
  const names = new Set<string>();
  for (const v of (m[1] as string).split(";")) {
    const colon = v.indexOf(":");
    const name = v.slice(0, colon);
    const value = v.slice(colon + 1);
    const rule = THEME_VARS.find(([re]) => re.test(name));
    if (colon <= 0 || !rule) throw new Error(`variável fora da gramática: ${JSON.stringify(v)}`);
    if (!rule[1](value)) throw new Error(`valor de tema fora da gramática: ${name}:${JSON.stringify(value)}`);
    if (names.has(name)) throw new Error(`variável repetida: ${name}`);
    names.add(name);
  }
  if (names.size !== THEME_VAR_COUNT) throw new Error(`folha do tema incompleta: ${names.size} variáveis`);
}

/** Marcas que nunca podem aparecer, mesmo que a gramática deixasse (defesa redundante). */
const FORBIDDEN = [
  "//evil",
  "evil.example",
  "@import",
  "expression(",
  "javascript:",
  "\\",
  "/*",
  "*/",
  "<",
  ">>",
  "!",
];

function assertSafeText(css: string): void {
  // `>` só aparece no combinador de coluna, com espaços: " > .nx-col".
  const withoutCombinator = css.replaceAll(" > .nx-col:nth-child(", "");
  if (withoutCombinator.includes(">")) throw new Error("'>' fora do combinador de coluna");
  for (const bad of FORBIDDEN) if (css.includes(bad)) throw new Error(`marca proibida na saída: ${bad}`);
  // só ASCII imprimível (o limite de bytes conta caracteres)
  if (!/^[\x20-\x7e]*$/.test(css)) throw new Error("caractere fora do ASCII imprimível");
}

// ------------------------------------------------------------------ testes

describe("generate (fuzz, T029): toda saída casa a gramática fechada", () => {
  it("as próprias conferências recusam saídas forjadas (a gramática não é vazia)", () => {
    const ctx: Ctx = { scope: "page", ids: new Set(["abcdefgh"]) };
    const bad = [
      ".nx-s-page .nx-n-abcdefgh{color:red}",
      ".nx-s-page .nx-n-abcdefgh{background-color:#000;}body{background:url(//evil)}",
      '.nx-s-page .nx-n-abcdefgh{background-image:url("//evil/x.png")}',
      ".nx-s-page .nx-n-abcdefgh{border-radius:x}",
      ".nx-s-page .nx-n-abcdefgh{display:none}",
      ".nx-s-page .nx-n-abcdefgh{color:#fff}",
      ".nx-s-page .nx-n-abcdefgh{color:#ffffffff}",
      ".nx-s-header .nx-n-abcdefgh{color:#ffffff}",
      ".nx-s-page .nx-n-zzzzzzzz{color:#ffffff}",
      ".nx-s-page .nx-n-a b{color:#ffffff}",
      "@import url(//evil);",
      "@container nx (max-width: 1px){.nx-s-page .nx-n-abcdefgh{display:none}}",
      "@container nx (max-width: 639.98px){.nx-s-page .nx-n-abcdefgh > .nx-col:nth-child(1){color:#ffffff}}",
      ".nx-s-page .nx-n-abcdefgh{order:1}",
    ];
    for (const css of bad) expect(() => checkNodeSheet(css, ctx), css).toThrow();
    expect(() =>
      checkNodeSheet(
        ".nx-s-page .nx-n-abcdefgh{color:var(--nx-on-primary)}" +
          "@container nx (max-width: 639.98px){.nx-s-page .nx-n-abcdefgh{display:none}" +
          ".nx-s-page .nx-n-abcdefgh > .nx-col:nth-child(2){order:0}}",
        ctx,
      ),
    ).not.toThrow();
    expect(() => checkThemeSheet(".nx-site{--nx-c-primary:#000;}body{x:y}")).toThrow();
  });

  it(`${DOCS} documentos hostis com semente fixa: gramática, determinismo e independência do tema`, () => {
    const r = prng(SEED);
    let nonEmpty = 0;
    let containers = 0;
    let images = 0;
    let veils = 0;
    let childRules = 0;
    for (let i = 0; i < DOCS; i++) {
      const ids = new Set<string>();
      const doc = randomDoc(r, ids);
      const scope = r.pick(["page", "header", "footer", "section"] as const);
      const shown = scope === "section" ? "page" : scope;
      const css = generateNodeCss(doc, scope);
      try {
        expect(css.length).toBeLessThanOrEqual(NODE_CSS_MAX_BYTES);
        assertSafeText(css);
        checkNodeSheet(css, { scope: shown, ids });
      } catch (err) {
        throw new Error(
          `documento #${i} (semente ${SEED}): ${(err as Error).message}\nsaída: ${css.slice(0, 400)}`,
        );
      }
      // determinística: mesma entrada, mesmos bytes
      expect(generateNodeCss(doc, scope)).toBe(css);
      // não depende do tema: gerar uma folha de tema aleatória no meio não muda nada
      if (i % 25 === 0) {
        generateThemeCss(randomTheme(r));
        expect(generateNodeCss(doc, scope)).toBe(css);
      }
      if (css.length > 0) nonEmpty++;
      if (css.includes("@container")) containers++;
      if (css.includes("url(")) images++;
      if (css.includes("linear-gradient(")) veils++;
      if (css.includes(" > .nx-col")) childRules++;
    }
    // O fuzz exercitou de fato os caminhos da gramática (não só folhas vazias).
    expect(nonEmpty).toBeGreaterThan(DOCS / 2);
    expect(containers).toBeGreaterThan(500);
    expect(images).toBeGreaterThan(500);
    expect(veils).toBeGreaterThan(100);
    expect(childRules).toBeGreaterThan(50);
    // nada vazou para o protótipo
    expect(Object.keys(Object.prototype)).toEqual([]);
  }, 120_000);

  it(`${THEMES} temas hostis: a folha do tema casa a gramática e fica no limite`, () => {
    const r = prng(SEED ^ 0x7e3a);
    for (let i = 0; i < THEMES; i++) {
      const theme = randomTheme(r);
      const css = generateThemeCss(theme);
      try {
        expect(css.length).toBeLessThanOrEqual(THEME_CSS_MAX_BYTES);
        assertSafeText(css.replaceAll('"', ""));
        checkThemeSheet(css);
      } catch (err) {
        throw new Error(`tema #${i} (semente ${SEED}): ${(err as Error).message}`);
      }
      expect(generateThemeCss(theme)).toBe(css);
    }
  }, 60_000);

  it("quickstart 38: valores maliciosos somem, os válidos continuam", () => {
    const css = generateNodeCss(
      {
        format: 1,
        scope: "page",
        types: {},
        nodes: [
          {
            id: "ok12ok34",
            type: "Text",
            props: {},
            style: {
              bg: { color: { hex: "#000;}body{background:url(//evil)}" } },
              radius: "x",
              shadow: "md",
            },
          },
          { id: "a b", type: "Text", props: {}, style: { radius: "md" } },
        ],
      },
      "page",
    );
    expect(css).not.toContain("//evil");
    expect(css).not.toContain("a b");
    expect(css).toContain(".nx-s-page .nx-n-ok12ok34{");
    expect(css).toContain("box-shadow:var(--nx-shadow-md)");
    expect(css).not.toContain("border-radius");
    checkNodeSheet(css, { scope: "page", ids: new Set(["ok12ok34"]) });
  });
});
