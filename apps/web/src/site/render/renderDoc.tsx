/**
 * Renderizador de documentos do site (research R4; contracts/blocks.md, "Regras de exibição";
 * FR-009, FR-047).
 *
 * `renderDoc(doc, ctx)` percorre a árvore de nós com o registro fechado `siteBlocks`. O documento
 * vem da rede e **nada nele é confiado**: um nó que não é objeto, com id fora do padrão, de tipo
 * desconhecido, com `props` que não é objeto ou com `children` que não é lista (num contêiner) é
 * ignorado, sem quebrar o resto da página. `Column` só é exibida como filha direta de `Section`,
 * e `Section` só exibe filhos `Column`.
 *
 * Classes, nunca estilo: o documento é envolvido por `nx-s-<escopo>` (`page`, `header`, `footer`;
 * um documento `section` é exibido como `page`) e cada nó recebe `nx-n-<id>`. A aparência vem só
 * das folhas geradas no servidor. Nenhum `style`, `innerHTML` ou classe vinda dos dados.
 *
 * Ganchos do editor (o mesmo renderizador aparece no canvas): `wrapNode` envolve cada nó exibido
 * (moldura de seleção) e `renderSlot` monta a lista de filhos de `Column`, `Grid` e da raiz
 * (zonas de soltura). Sem ganchos, vale a identidade.
 */
import { Fragment, type ReactNode } from "react";
import { blockFor, type RenderContext, type RenderedNode } from "./registry.ts";

export type { RenderContext, RenderedNode } from "./registry.ts";

/** Escopo de exibição (classe `nx-s-<escopo>`). */
export type DisplayScope = "page" | "header" | "footer";

/** Id de nó aceito como classe (`nx-n-<id>`); não colide com classes do Tailwind. */
export const NODE_ID_PATTERN = /^[a-z0-9]{8,16}$/;

/**
 * Teto defensivo de profundidade da recursão. O formato permite 4 níveis de `Section`/`Grid`
 * (mais as colunas); acima disto o documento não é válido e o resto do ramo é ignorado.
 */
const MAX_DEPTH = 16;
/** Teto defensivo de nós exibidos numa lista (o servidor já limita o documento a 200 nós). */
const MAX_SIBLINGS = 500;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Escopo de exibição de um documento; desconhecido vira `page` (nunca vira classe). */
export function displayScopeOf(scope: unknown): DisplayScope {
  if (scope === "header" || scope === "footer") return scope;
  return "page";
}

type Place = "root" | "section" | "slot";

function renderList(list: unknown[], ctx: RenderContext, depth: number, place: Place): ReactNode[] {
  const out: ReactNode[] = [];
  for (const [i, raw] of list.slice(0, MAX_SIBLINGS).entries()) {
    const rendered = renderNode(raw, ctx, depth, place);
    if (rendered === null) continue;
    out.push(<Fragment key={`${i}:${rendered.id}`}>{rendered.node}</Fragment>);
  }
  return out;
}

function slot(ctx: RenderContext, parentId: string | null, rendered: ReactNode[]): ReactNode {
  return ctx.renderSlot ? ctx.renderSlot(parentId, rendered) : rendered;
}

function renderNode(
  raw: unknown,
  ctx: RenderContext,
  depth: number,
  place: Place,
): { id: string; node: ReactNode } | null {
  if (depth > MAX_DEPTH || !isObject(raw)) return null;
  const { id, type, props } = raw;
  if (typeof id !== "string" || !NODE_ID_PATTERN.test(id)) return null;
  const entry = blockFor(type);
  if (entry === null || !isObject(props)) return null;
  // `Column` só existe como filha direta de `Section`, e `Section` só tem colunas.
  if ((entry.container === "column") !== (place === "section")) return null;

  // Montado de uma vez (sem atribuir `x.style = …`, que o teste estático trata como CSSOM).
  const info: RenderedNode = {
    id,
    type: type as string,
    props,
    ...("style" in raw ? { style: raw.style } : {}),
    ...("responsive" in raw ? { responsive: raw.responsive } : {}),
  };

  let children: ReactNode;
  if (entry.container !== false) {
    if (!Array.isArray(raw.children)) return null;
    info.children = raw.children;
    children =
      entry.container === "section"
        ? renderList(raw.children, ctx, depth + 1, "section")
        : slot(ctx, id, renderList(raw.children, ctx, depth + 1, "slot"));
  }

  const Component = entry.component;
  const element = (
    <Component id={id} className={`nx-n-${id}`} props={props} ctx={ctx}>
      {children}
    </Component>
  );
  return { id, node: ctx.wrapNode ? ctx.wrapNode(info, element) : element };
}

/**
 * Exibe um documento (`page`, `header`, `footer` ou `section`) vindo da rede. Documento
 * malformado (não é objeto, sem `nodes` ou `nodes` que não é lista) exibe só o envoltório vazio.
 */
export function renderDoc(doc: unknown, ctx: RenderContext): ReactNode {
  const scope = displayScopeOf(isObject(doc) ? doc.scope : undefined);
  const nodes = isObject(doc) && Array.isArray(doc.nodes) ? doc.nodes : [];
  return <div className={`nx-s-${scope}`}>{slot(ctx, null, renderList(nodes, ctx, 0, "root"))}</div>;
}
