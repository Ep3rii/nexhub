import { type NodeType, nodeRegistry } from "@nexhub/shared/site/nodes/index";
import type { LucideIcon } from "lucide-react";
import type { FieldDef } from "../fields/types.ts";

/**
 * Definição de um tipo de nó no editor (T088; contracts/blocks.md, "Registrar blocos de fases
 * futuras", passo 3; FR-014): rótulo, ícone, descrição da paleta, campos da aba "Conteúdo" e
 * valores iniciais. O rótulo e os valores iniciais vêm do `nodeRegistry` (shared), para que o
 * editor, a validação e as mensagens do servidor usem os mesmos nomes e o mesmo ponto de partida.
 */
export interface EditorBlockDef {
  type: NodeType;
  /** Rótulo pt-BR (igual ao do `nodeRegistry`). */
  label: string;
  /** Ícone da paleta e da Estrutura (decorativo: sempre acompanhado do rótulo). */
  icon: LucideIcon;
  /** Frase curta da paleta e do diálogo de inserção. */
  description: string;
  /** Aparece na paleta. `Column` não: nasce e some com a `Section` (contracts/blocks.md). */
  insertable: boolean;
  /** Campos das props (aba "Conteúdo"), na ordem de exibição. */
  fields: readonly FieldDef[];
  /** Props de um nó novo (as do `nodeRegistry`). */
  initialProps(): Record<string, unknown>;
}

type BlockSpec = Pick<EditorBlockDef, "icon" | "description" | "fields"> & { insertable?: boolean };

export function defineEditorBlock(type: NodeType, spec: BlockSpec): EditorBlockDef {
  const node = nodeRegistry[type];
  return Object.freeze({
    type,
    label: node.label,
    icon: spec.icon,
    description: spec.description,
    insertable: spec.insertable ?? true,
    fields: Object.freeze([...spec.fields]),
    initialProps: () => node.defaultProps(),
  });
}

/** Texto do campo (para `describe` das listas). */
export const textOf = (v: unknown): string => (typeof v === "string" ? v : "");
