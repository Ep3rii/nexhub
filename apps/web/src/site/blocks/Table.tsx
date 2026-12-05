/**
 * Bloco `Table` do site público (contracts/blocks.md, "Table (v1)"; FR-008a).
 *
 * Exibição acessível: `<div role="region" aria-labelledby="<id da caption>" tabindex="0">` com
 * rolagem horizontal própria (a página nunca rola de lado por causa da tabela), `<table>`,
 * `<caption>`, `<th scope="col">` nos cabeçalhos e, com `rowHeaders`, `<th scope="row">` na
 * primeira coluna. A região é focável para quem usa teclado poder rolá-la.
 *
 * Os dados vêm da rede e são conferidos aqui com checagens baratas: sem cabeçalho válido, o bloco
 * é omitido; colunas e linhas acima dos limites são cortadas; uma linha com menos células é
 * completada com células vazias. Uma célula com link indisponível mostra só o texto (`SiteLink`).
 */
import { useId } from "react";
import { SiteLink } from "../render/Link.tsx";
import type { BlockComponentProps } from "../render/registry.ts";

/** Limites do formato (contracts/blocks.md); acima deles o excedente é ignorado. */
const MAX_COLUMNS = 8;
const MAX_ROWS = 100;
const MAX_CAPTION = 200;
const MAX_HEADER = 120;
const MAX_CELL = 500;

/** Nome da região quando a legenda está vazia (rascunho). */
const FALLBACK_LABEL = "Tabela";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const clip = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

interface Cell {
  text: string;
  link: unknown;
}

function cellOf(raw: unknown): Cell {
  if (!isObject(raw)) return { text: "", link: undefined };
  return { text: clip(raw.text, MAX_CELL), link: raw.link };
}

function CellContent({ cell }: { cell: Cell }) {
  if (cell.text === "") return null;
  if (cell.link === undefined) return <>{cell.text}</>;
  return (
    <SiteLink link={cell.link} className="underline underline-offset-2">
      {cell.text}
    </SiteLink>
  );
}

const TH = "border-b-2 border-current px-3 py-2 text-start align-top font-semibold";
const TD = "border-b border-current/30 px-3 py-2 align-top";

export function Table({ className, props }: BlockComponentProps) {
  const captionId = `nx-t-${useId().replace(/[^A-Za-z0-9_-]/g, "")}-caption`;
  const table = props.table;
  if (!isObject(table) || !Array.isArray(table.header)) return null;

  const header = table.header.slice(0, MAX_COLUMNS).map((h) => clip(h, MAX_HEADER));
  if (header.length === 0) return null;
  const rows = (Array.isArray(table.rows) ? table.rows : [])
    .slice(0, MAX_ROWS)
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) => header.map((_, i) => cellOf(row[i])));
  const rowHeaders = table.rowHeaders === true;
  const caption = clip(table.caption, MAX_CAPTION);
  const hasCaption = caption.trim() !== "";

  return (
    // biome-ignore lint/a11y/useSemanticElements: região de rolagem exigida pelo contrato (FR-008a)
    <div
      className={`${className} nx-table max-w-full min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--nx-c-text)]`}
      role="region"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a região rola sozinha e precisa de foco pelo teclado (FR-008a)
      tabIndex={0}
      {...(hasCaption ? { "aria-labelledby": captionId } : { "aria-label": FALLBACK_LABEL })}
    >
      <table className="w-full border-collapse text-start">
        {hasCaption && (
          <caption id={captionId} className="mb-2 text-start font-semibold">
            {caption}
          </caption>
        )}
        <thead>
          <tr>
            {header.map((h, i) => (
              // A posição é a identidade da coluna (o formato não tem ids de coluna).
              // biome-ignore lint/suspicious/noArrayIndexKey: colunas sem id próprio
              <th key={i} scope="col" className={TH}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: linhas sem id próprio
            <tr key={r}>
              {row.map((cell, c) =>
                rowHeaders && c === 0 ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: células sem id próprio
                  <th key={c} scope="row" className={TH}>
                    <CellContent cell={cell} />
                  </th>
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: células sem id próprio
                  <td key={c} className={TD}>
                    <CellContent cell={cell} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
