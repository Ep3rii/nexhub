import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { type NodeType, nodeRegistry } from "@nexhub/shared/site/nodes/index";
import { find } from "@nexhub/shared/site/tree";

/**
 * Textos pt-BR dos anúncios da região `aria-live` do editor (research R9, FR-043). São montados a
 * partir do **modelo depois do comando**, nunca do alvo do arrasto: tipo do bloco, contêiner de
 * destino e posição real "N de M" ("Texto movido para a coluna 2, posição 1 de 3"). Os anúncios
 * completos (com o nome da seção, exclusão, colar…) entram na US6.
 */

/** Gênero gramatical do rótulo de cada tipo, para "movido" / "movida". */
const FEMININE: ReadonlySet<NodeType> = new Set<NodeType>([
  "Section",
  "Column",
  "Grid",
  "Image",
  "Table",
  "LinkBar",
]);

export function nodeLabel(type: NodeType): string {
  return nodeRegistry[type]?.label ?? type;
}

const MAX_SUMMARY = 40;

/** Primeiro texto encontrado num valor JSON (props do bloco: texto formatado, rótulos, títulos). */
function firstText(value: unknown, depth = 0): string {
  if (depth > 8 || value === null || typeof value !== "object") return "";
  if (Array.isArray(value)) {
    for (const v of value) {
      const t = firstText(v, depth + 1);
      if (t) return t;
    }
    return "";
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.text === "string" && obj.text.trim() !== "") return obj.text;
  for (const v of Object.values(obj)) {
    const t = firstText(v, depth + 1);
    if (t) return t;
  }
  return "";
}

/** Resumo curto do conteúdo do bloco (rótulo, título ou começo do texto), ou "". */
export function nodeSummary(node: DocNode): string {
  const p = node.props;
  const raw =
    typeof p.label === "string" && p.label.trim() !== ""
      ? p.label
      : typeof p.title === "string" && p.title.trim() !== ""
        ? p.title
        : node.type === "Text"
          ? firstText(p.content)
          : "";
  const flat = raw.replace(/\s+/g, " ").trim();
  return flat.length > MAX_SUMMARY ? `${flat.slice(0, MAX_SUMMARY - 1)}…` : flat;
}

/** Contêiner de destino com artigo: "a coluna 2", "a grade “Serviços”", "a página". */
export function containerPhrase(doc: Doc, parent: DocNode | null): string {
  if (!parent) {
    switch (doc.scope) {
      case "header":
        return "o cabeçalho";
      case "footer":
        return "o rodapé";
      case "section":
        return "a seção salva";
      default:
        return "a página";
    }
  }
  const summary = nodeSummary(parent);
  const named = summary ? ` “${summary}”` : "";
  if (parent.type === "Column") {
    const column = find(doc, parent.id);
    return `a coluna ${(column?.index ?? 0) + 1}`;
  }
  if (parent.type === "Grid") return `a grade${named}`;
  if (parent.type === "Section") return `a seção${named}`;
  return `o bloco ${nodeLabel(parent.type)}`;
}

/** "Texto movido para a coluna 2, posição 1 de 3." (a partir do documento depois do comando). */
export function moveAnnouncement(doc: Doc, id: string): string {
  const found = find(doc, id);
  if (!found) return "Bloco não encontrado.";
  const { node, parent, index } = found;
  const siblings = parent ? (parent.children?.length ?? 0) : doc.nodes.length;
  const moved = FEMININE.has(node.type) ? "movida" : "movido";
  return `${nodeLabel(node.type)} ${moved} para ${containerPhrase(doc, parent)}, posição ${index + 1} de ${siblings}.`;
}

/** Motivo de um comando de mover recusado, no mesmo formato do anúncio. */
export function moveFailureAnnouncement(message: string): string {
  return `Não é possível mover: ${message}`;
}
