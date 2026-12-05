import type { Link } from "./link-check.ts";
import type { Inline, TextBlock, TextDoc, TextRun } from "./richtext.ts";

/**
 * Conversões entre a AST do texto formatado (`TextDoc`, richtext.ts) e o JSON do ProseMirror do
 * campo do editor (research R6), sem importar o ProseMirror. Funções puras.
 *
 * Esquema do ProseMirror que o campo do editor deve declarar (espelho da AST):
 * - nós: `doc` (block+), `paragraph` (inline*), `heading` (`attrs.level` 2–4, inline*),
 *   `bullet_list` e `ordered_list` (list_item+), `list_item` (um `paragraph`, sem aninhamento),
 *   `text` e `hard_break`;
 * - marcas: `strong`, `em` e `link` (`attrs.link` = `Link` tipado, nunca `href`).
 *
 * `pmToAst` é tolerante (o que não existe no esquema é descartado; o servidor revalida a AST) e
 * devolve a forma canônica: trechos vizinhos com a mesma formatação juntos, links vizinhos iguais
 * juntos, sem trechos vazios e documento com só um parágrafo vazio = `blocks: []`.
 */

export type PmMark = { type: string; attrs?: Record<string, unknown> };
export type PmNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  text?: string;
  marks?: PmMark[];
};

// ------------------------------------------------------------------ AST → ProseMirror

function runToPm(run: TextRun, link?: Link): PmNode {
  const marks: PmMark[] = [];
  if (run.b) marks.push({ type: "strong" });
  if (run.i) marks.push({ type: "em" });
  if (link) marks.push({ type: "link", attrs: { link } });
  return marks.length ? { type: "text", text: run.text, marks } : { type: "text", text: run.text };
}

function inlinesToPm(c: Inline[]): PmNode[] {
  const out: PmNode[] = [];
  for (const i of c) {
    if (i.t === "text") out.push(runToPm(i));
    else if (i.t === "br") out.push({ type: "hard_break" });
    else for (const r of i.c) out.push(runToPm(r, i.link));
  }
  return out;
}

function withContent(type: string, content: PmNode[], attrs?: Record<string, unknown>): PmNode {
  const node: PmNode = attrs ? { type, attrs } : { type };
  if (content.length) node.content = content;
  return node;
}

function blockToPm(b: TextBlock): PmNode {
  switch (b.t) {
    case "p":
      return withContent("paragraph", inlinesToPm(b.c));
    case "h":
      return withContent("heading", inlinesToPm(b.c), { level: b.level });
    default:
      return {
        type: b.t === "ul" ? "bullet_list" : "ordered_list",
        content: b.items.map((item) => ({
          type: "list_item",
          content: [withContent("paragraph", inlinesToPm(item))],
        })),
      };
  }
}

export function astToPm(doc: TextDoc): PmNode {
  const content = doc.blocks.map(blockToPm);
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

// ------------------------------------------------------------------ ProseMirror → AST

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// Os mesmos caracteres que `safeText` (text.ts) recusa, para o que vem colado não invalidar a AST:
// `\n` e os separadores de linha Unicode viram quebra de linha, TAB vira espaço e os controles
// (C0, DEL, C1) e as marcas invisíveis de direção somem.
const LINE_BREAKS = /\r\n|[\r\u2028\u2029]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: remover caracteres de controle é o objetivo
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const NL = "\n";

/** Limite de caracteres de um trecho (contracts/blocks.md); trechos maiores são divididos. */
const RUN_MAX = 5_000;

type Fmt = { b: boolean; i: boolean; link: Link | null; linkKey: string };
type Piece = { kind: "text"; text: string; fmt: Fmt } | { kind: "br" };

function markFmt(marks: unknown): Fmt {
  const fmt: Fmt = { b: false, i: false, link: null, linkKey: "" };
  if (!Array.isArray(marks)) return fmt;
  for (const m of marks) {
    if (!isObject(m)) continue;
    if (m.type === "strong") fmt.b = true;
    else if (m.type === "em") fmt.i = true;
    else if (m.type === "link" && isObject(m.attrs) && isObject(m.attrs.link)) {
      fmt.link = m.attrs.link as Link;
      fmt.linkKey = JSON.stringify(m.attrs.link);
    }
  }
  return fmt;
}

function collectPieces(nodes: unknown, out: Piece[]): void {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (!isObject(n)) continue;
    if (n.type === "hard_break") {
      out.push({ kind: "br" });
    } else if (n.type === "text" && typeof n.text === "string") {
      const fmt = markFmt(n.marks);
      // NFC antes de dividir: o servidor normaliza em NFC (safeText) e a normalização pode mudar o
      // tamanho do trecho; assim o limite de 5.000 vale sobre o texto que será gravado.
      const parts = n.text
        .normalize("NFC")
        .replace(LINE_BREAKS, NL)
        .replace(/\t/g, " ")
        .replace(CONTROLS, "")
        .split(NL);
      parts.forEach((text, idx) => {
        if (idx > 0) out.push({ kind: "br" });
        if (text !== "") out.push({ kind: "text", text, fmt });
      });
    }
  }
}

function run(text: string, fmt: Fmt): TextRun {
  const r: TextRun = { t: "text", text };
  if (fmt.b) r.b = true;
  if (fmt.i) r.i = true;
  return r;
}

const sameFmt = (a: Fmt, b: Fmt) => a.b === b.b && a.i === b.i;

/** Monta a lista canônica de inlines a partir das peças. */
function piecesToInlines(pieces: Piece[]): Inline[] {
  const out: Inline[] = [];
  let pendingFmt: Fmt | null = null;
  for (const p of pieces) {
    if (p.kind === "br") {
      out.push({ t: "br" });
      pendingFmt = null;
      continue;
    }
    const last = out[out.length - 1];
    if (p.fmt.link) {
      if (last && last.t === "link" && pendingFmt?.linkKey === p.fmt.linkKey) {
        const lastRun = last.c[last.c.length - 1];
        if (lastRun && pendingFmt && sameFmt(pendingFmt, p.fmt)) lastRun.text += p.text;
        else last.c.push(run(p.text, p.fmt));
      } else {
        out.push({ t: "link", link: p.fmt.link, c: [run(p.text, p.fmt)] });
      }
    } else if (last && last.t === "text" && pendingFmt && !pendingFmt.link && sameFmt(pendingFmt, p.fmt)) {
      last.text += p.text;
    } else {
      out.push(run(p.text, p.fmt));
    }
    pendingFmt = p.fmt;
  }
  return splitLongRuns(out);
}

/** Divide `text` em pedaços de até `RUN_MAX` unidades UTF-16, sem partir um par substituto. */
function chunks(text: string): string[] {
  if (text.length <= RUN_MAX) return [text];
  const out: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + RUN_MAX, text.length);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
    out.push(text.slice(start, end));
    start = end;
  }
  return out;
}

function splitRuns(runs: TextRun[]): TextRun[] {
  return runs.flatMap((r) => chunks(r.text).map((text) => ({ ...r, text })));
}

function splitLongRuns(inlines: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const i of inlines) {
    if (i.t === "text") out.push(...splitRuns([i]));
    else if (i.t === "link") out.push({ t: "link", link: i.link, c: splitRuns(i.c) });
    else out.push(i);
  }
  return out;
}

function inlinesOf(node: Record<string, unknown>): Inline[] {
  const pieces: Piece[] = [];
  collectPieces(node.content, pieces);
  return piecesToInlines(pieces);
}

function listItems(list: Record<string, unknown>): Inline[][] {
  const items: Inline[][] = [];
  if (!Array.isArray(list.content)) return items;
  for (const li of list.content) {
    if (!isObject(li) || li.type !== "list_item" || !Array.isArray(li.content)) continue;
    // Vários parágrafos num item viram um só, separados por quebra de linha; listas aninhadas
    // não existem no esquema e são descartadas.
    const pieces: Piece[] = [];
    let first = true;
    for (const child of li.content) {
      if (!isObject(child) || child.type !== "paragraph") continue;
      if (!first) pieces.push({ kind: "br" });
      collectPieces(child.content, pieces);
      first = false;
    }
    items.push(piecesToInlines(pieces));
  }
  return items;
}

export function pmToAst(pm: unknown): TextDoc {
  const blocks: TextBlock[] = [];
  if (isObject(pm) && pm.type === "doc" && Array.isArray(pm.content)) {
    for (const n of pm.content) {
      if (!isObject(n)) continue;
      if (n.type === "paragraph") blocks.push({ t: "p", c: inlinesOf(n) });
      else if (n.type === "heading") {
        const raw = isObject(n.attrs) ? Number(n.attrs.level) : 2;
        const level = (raw >= 4 ? 4 : raw === 3 ? 3 : 2) as 2 | 3 | 4;
        blocks.push({ t: "h", level, c: inlinesOf(n) });
      } else if (n.type === "bullet_list" || n.type === "ordered_list") {
        const items = listItems(n);
        if (items.length) blocks.push({ t: n.type === "bullet_list" ? "ul" : "ol", items });
      }
    }
  }
  const only = blocks[0];
  if (blocks.length === 1 && only?.t === "p" && only.c.length === 0) return { v: 1, blocks: [] };
  return { v: 1, blocks };
}

/** Forma canônica de uma AST (a mesma que `pmToAst` devolve). */
export function normalizeTextDoc(doc: TextDoc): TextDoc {
  return pmToAst(astToPm(doc));
}
