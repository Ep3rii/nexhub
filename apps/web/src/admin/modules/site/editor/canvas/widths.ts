import type { Doc, DocNode } from "@nexhub/shared/site/doc";

/**
 * Larguras da prévia do canvas (research R22, "Prévia responsiva"; FR-010b): Celular 390 px,
 * Tablet 768 px e Computador 1280 px. A troca é só de **classe** (sem `style`): como os blocos e a
 * folha gerada usam consultas de contêiner (`@container nx`), o canvas mostra o que o site mostra
 * naquela largura. As três caem nas faixas de contracts/blocks.md ("Tamanhos de tela"): celular
 * abaixo de 640 px, tablet de 640 a 1023 px e computador a partir de 1024 px.
 */
export type CanvasWidth = "mobile" | "tablet" | "desktop";

export const CANVAS_WIDTHS: readonly CanvasWidth[] = ["mobile", "tablet", "desktop"];

export const CANVAS_WIDTH_PX: Readonly<Record<CanvasWidth, number>> = {
  mobile: 390,
  tablet: 768,
  desktop: 1280,
};

/** Rótulo do grupo de opções ("Celular (390 px)"). */
export const CANVAS_WIDTH_LABEL: Readonly<Record<CanvasWidth, string>> = {
  mobile: "Celular",
  tablet: "Tablet",
  desktop: "Computador",
};

/** Classe de largura do canvas (classes fixas, conhecidas pelo Tailwind no build). */
export const CANVAS_WIDTH_CLASS: Readonly<Record<CanvasWidth, string>> = {
  mobile: "w-[390px]",
  tablet: "w-[768px]",
  desktop: "w-[1280px]",
};

/** Selo do nó oculto na largura atual ("Oculto no celular"). */
export const HIDDEN_BADGE: Readonly<Record<CanvasWidth, string>> = {
  mobile: "Oculto no celular",
  tablet: "Oculto no tablet",
  desktop: "Oculto no computador",
};

export function isCanvasWidth(value: unknown): value is CanvasWidth {
  return value === "mobile" || value === "tablet" || value === "desktop";
}

/**
 * O nó está oculto nesta largura (`responsive.hide[largura] === true`)? O valor vem do
 * renderizador sem conferência, então tudo é lido com cuidado.
 */
export function hiddenAt(responsive: unknown, width: CanvasWidth): boolean {
  if (typeof responsive !== "object" || responsive === null) return false;
  const hide = (responsive as { hide?: unknown }).hide;
  if (typeof hide !== "object" || hide === null) return false;
  return Object.hasOwn(hide, width) && (hide as Record<string, unknown>)[width] === true;
}

/**
 * Cópia do documento sem `responsive.hide`, só para a folha do canvas: no canvas o nó oculto
 * continua visível (esmaecido, com o selo), em vez do `display:none` da folha do site. Nós sem
 * `hide` mantêm a identidade.
 */
export function withoutHide(doc: Doc): Doc {
  const strip = (list: readonly DocNode[]): DocNode[] => {
    let changed = false;
    const out = list.map((node) => {
      let next = node;
      if (node.responsive?.hide !== undefined) {
        const { hide: _hide, ...rest } = node.responsive;
        next = { ...node };
        if (Object.keys(rest).length > 0) next.responsive = rest;
        else delete next.responsive;
      }
      if (node.children) {
        const children = strip(node.children);
        if (children !== node.children) next = { ...next, children };
      }
      if (next !== node) changed = true;
      return next;
    });
    return changed ? out : (list as DocNode[]);
  };
  const nodes = strip(doc.nodes);
  return nodes === doc.nodes ? doc : { ...doc, nodes };
}
