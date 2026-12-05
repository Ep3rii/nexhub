/**
 * Exibição do texto formatado (`TextDoc`, FR-008; contracts/blocks.md, "Texto formatado";
 * research R4, R6).
 *
 * A AST vem da rede e não é confiada: cada bloco e cada trecho é conferido aqui (checagens
 * baratas, sem Zod, que não entra no casco público). O que não tem a forma esperada é ignorado,
 * sem quebrar o resto. Só saem `p`, `h2`–`h4`, `ul`/`ol`/`li`, `strong`, `em`, `a` (por
 * `SiteLink`) e `br`; os textos entram como texto React (escapados). Nada de HTML, estilo ou
 * classe vindos dos dados.
 */
import { Fragment, type ReactNode } from "react";
import { SiteLink } from "./Link.tsx";

/** Teto defensivo de blocos e de itens exibidos (o servidor já limita a 200 e a 100). */
const MAX_BLOCKS = 200;
const MAX_LIST_ITEMS = 100;
const MAX_INLINES = 2_000;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Trecho de texto simples, com negrito e itálico opcionais. */
function renderRun(run: unknown, key: string): ReactNode {
  if (!isObject(run) || run.t !== "text" || typeof run.text !== "string" || run.text === "") return null;
  let out: ReactNode = run.text;
  if (run.i === true) out = <em>{out}</em>;
  if (run.b === true) out = <strong>{out}</strong>;
  return <Fragment key={key}>{out}</Fragment>;
}

/** Lista de trechos inline (texto, link e quebra de linha). */
function renderInlines(inlines: unknown, prefix: string): ReactNode[] {
  if (!Array.isArray(inlines)) return [];
  const out: ReactNode[] = [];
  for (const [i, inline] of inlines.slice(0, MAX_INLINES).entries()) {
    const key = `${prefix}.${i}`;
    if (!isObject(inline)) continue;
    if (inline.t === "text") {
      const run = renderRun(inline, key);
      if (run !== null) out.push(run);
    } else if (inline.t === "br") {
      out.push(<br key={key} />);
    } else if (inline.t === "link") {
      // Sem link dentro de link: o conteúdo do link só aceita trechos de texto.
      const runs = Array.isArray(inline.c)
        ? inline.c.slice(0, MAX_INLINES).map((run, j) => renderRun(run, `${key}.${j}`))
        : [];
      if (runs.every((r) => r === null)) continue;
      out.push(
        <SiteLink key={key} link={inline.link}>
          {runs}
        </SiteLink>,
      );
    }
  }
  return out;
}

function renderBlock(block: unknown, key: string): ReactNode {
  if (!isObject(block)) return null;
  switch (block.t) {
    case "p":
      return <p key={key}>{renderInlines(block.c, key)}</p>;
    case "h": {
      const content = renderInlines(block.c, key);
      // Sem h1: o título da página é o h1 (contracts/blocks.md, "Regras de exibição", 6).
      if (block.level === 2) return <h2 key={key}>{content}</h2>;
      if (block.level === 3) return <h3 key={key}>{content}</h3>;
      if (block.level === 4) return <h4 key={key}>{content}</h4>;
      return null;
    }
    case "ul":
    case "ol": {
      if (!Array.isArray(block.items)) return null;
      const items = block.items.slice(0, MAX_LIST_ITEMS).map((item, i) => {
        // A posição no documento é a identidade do item (a AST não tem ids).
        const itemKey = `${key}.${i}`;
        return Array.isArray(item) ? <li key={itemKey}>{renderInlines(item, itemKey)}</li> : null;
      });
      if (items.every((i) => i === null)) return null;
      return block.t === "ul" ? <ul key={key}>{items}</ul> : <ol key={key}>{items}</ol>;
    }
    default:
      return null;
  }
}

export interface RichTextProps {
  /** `TextDoc` como veio do documento (não confiável). */
  doc: unknown;
}

/** Exibe um `TextDoc`; documento malformado não exibe nada. */
export function RichText({ doc }: RichTextProps): ReactNode {
  if (!isObject(doc) || doc.v !== 1 || !Array.isArray(doc.blocks)) return null;
  return <>{doc.blocks.slice(0, MAX_BLOCKS).map((block, i) => renderBlock(block, `b${i}`))}</>;
}

/** O `TextDoc` tem algum texto visível (usado por blocos que omitem o vazio). */
export function richTextHasText(doc: unknown): boolean {
  if (!isObject(doc) || !Array.isArray(doc.blocks)) return false;
  const hasRun = (inlines: unknown): boolean =>
    Array.isArray(inlines) &&
    inlines.some(
      (inline) =>
        isObject(inline) &&
        ((inline.t === "text" && typeof inline.text === "string" && inline.text.trim() !== "") ||
          (inline.t === "link" && hasRun(inline.c))),
    );
  return doc.blocks.some(
    (block) =>
      isObject(block) &&
      (hasRun(block.c) || (Array.isArray(block.items) && block.items.some((item) => hasRun(item)))),
  );
}
