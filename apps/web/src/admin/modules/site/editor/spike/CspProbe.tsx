import type { PmNode } from "@nexhub/shared/site/richtext-convert";
import { GripVertical } from "lucide-react";
import { useState } from "react";
import { cn } from "../../../../../ui/cn.ts";
import { type DndMove, DndRoot, useSortableItem } from "../dnd/DndRoot.tsx";
import { RichTextField } from "../richtext/RichTextField.tsx";

/**
 * Tela de teste TEMPORÁRIA (T065, spike de CSP; removida em T095): monta o `DndRoot` mínimo e o
 * campo ProseMirror mínimo dentro do painel, sob a CSP real, para o e2e `editor-csp` confirmar
 * zero violações na carga, no arrasto com mouse e teclado e na digitação com formatação.
 * Rota fora do menu: `#/admin/site/sonda-csp`.
 */

const GROUP = "sonda";

const INITIAL = [
  { id: "bloco-a", label: "Bloco A" },
  { id: "bloco-b", label: "Bloco B" },
  { id: "bloco-c", label: "Bloco C" },
];

function SortableBlock({ id, label, index }: { id: string; label: string; index: number }) {
  const { ref, handleRef, isDragging } = useSortableItem({ id, index, group: GROUP, label });
  return (
    <li
      ref={ref}
      data-testid={id}
      className={cn(
        "flex items-center gap-3 rounded-md border border-ink-300 bg-white p-3",
        isDragging && "opacity-60",
      )}
    >
      <button
        ref={handleRef}
        type="button"
        aria-label={`Mover ${label}`}
        aria-roledescription="bloco arrastável"
        className="inline-flex min-h-10 min-w-10 cursor-grab items-center justify-center rounded-md text-ink-700 hover:bg-ink-100"
      >
        <GripVertical aria-hidden="true" className="size-5" />
      </button>
      <span>{label}</span>
    </li>
  );
}

function reorder<T>(list: T[], move: DndMove): T[] {
  const next = [...list];
  const [item] = next.splice(move.from.index, 1);
  if (item !== undefined) next.splice(move.to.index, 0, item);
  return next;
}

export default function CspProbe() {
  const [blocks, setBlocks] = useState(INITIAL);
  const [text, setText] = useState<PmNode | null>(null);
  return (
    <section className="flex max-w-2xl flex-col gap-6">
      {/* sem o PageHeader de common.tsx: o chunk dele traz a Radix (fora das exceções de T006) */}
      <h1 tabIndex={-1} className="text-2xl font-semibold text-ink-900 outline-none">
        Sonda de CSP do editor
      </h1>
      <p className="text-ink-700">
        Tela de teste do arrastar e soltar e do texto formatado sob a política de segurança de conteúdo.
      </p>
      <DndRoot onMove={(m) => setBlocks((list) => reorder(list, m))}>
        <ul aria-label="Blocos de teste" className="flex flex-col gap-2">
          {blocks.map((b, i) => (
            <SortableBlock key={b.id} id={b.id} label={b.label} index={i} />
          ))}
        </ul>
      </DndRoot>
      <p data-testid="ordem" className="text-sm text-ink-700">
        Ordem: {blocks.map((b) => b.label).join(", ")}
      </p>
      <RichTextField label="Texto de teste" onChange={setText} />
      <p data-testid="marcas" className="text-sm text-ink-700">
        Trechos em negrito: {countStrong(text)}
      </p>
    </section>
  );
}

function countStrong(node: PmNode | null): number {
  if (!node) return 0;
  const own = node.marks?.some((m) => m.type === "strong") ? 1 : 0;
  return own + (node.content ?? []).reduce((n, c) => n + countStrong(c), 0);
}
