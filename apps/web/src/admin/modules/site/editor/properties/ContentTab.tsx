import { formatNumber } from "@nexhub/shared/i18n/format";
import type { DocNode } from "@nexhub/shared/site/doc";
import { isSectionLayout, layoutColumns } from "@nexhub/shared/site/style/tokens";
import { useState } from "react";
import { ConfirmDialog } from "../../../../../ui/Dialog.tsx";
import { editorBlockFor, SECTION_LAYOUT_LABELS } from "../blocks/index.ts";
import { FieldList } from "../fields/FieldRenderer.tsx";
import { FIELD_OK, type FieldResult } from "../fields/types.ts";
import { useEditor } from "../model/EditorModel.tsx";
import { layoutChangeMoves } from "../model/state.ts";
import { toFieldResult } from "./helpers.ts";

type Props = Record<string, unknown>;

/**
 * Aba "Conteúdo" (T087, T088): os campos do tipo (`editorBlocks`), cada alteração um comando
 * `updateProps`. Trocar o `layout` de uma `Section` para menos colunas com conteúdo nas colunas
 * retiradas pede confirmação; confirmado, o modelo move o conteúdo para a última coluna mantida
 * num único passo de desfazer (contracts/blocks.md, "Section").
 */
export function ContentTab({ node }: { node: DocNode }) {
  const { state, run } = useEditor();
  const def = editorBlockFor(node.type);
  const [pending, setPending] = useState<{ patch: Props; moves: number; keep: number; label: string } | null>(
    null,
  );
  const [message, setMessage] = useState<string | null>(null);

  const apply = (patch: Props): FieldResult => {
    const r = toFieldResult(run({ type: "updateProps", id: node.id, props: patch }));
    setMessage(null);
    return r;
  };

  const onPatch = (patch: Props): FieldResult => {
    const layout = patch.layout;
    if (node.type === "Section" && isSectionLayout(layout) && layout !== node.props.layout) {
      const moves = layoutChangeMoves(state.doc, node.id, layout);
      if (moves > 0) {
        // nada muda até a confirmação: o campo continua com o valor do modelo
        setPending({ patch, moves, keep: layoutColumns(layout), label: SECTION_LAYOUT_LABELS[layout] });
        return FIELD_OK;
      }
    }
    return apply(patch);
  };

  if (!def || def.fields.length === 0)
    return (
      <p className="text-sm text-ink-700">
        Este bloco não tem conteúdo próprio. Use as abas "Aparência" e "Tamanho de tela".
      </p>
    );

  return (
    <div className="flex flex-col gap-4">
      <FieldList fields={def.fields} props={node.props} onPatch={onPatch} />
      {message && (
        <p role="alert" className="text-sm font-medium text-red-800">
          {message}
        </p>
      )}
      {pending && (
        <ConfirmDialog
          title="Reduzir as colunas da seção?"
          description={`Com "${pending.label}", ${
            pending.moves === 1
              ? "1 bloco das colunas retiradas vai"
              : `${formatNumber(pending.moves)} blocos das colunas retiradas vão`
          } para o fim da coluna ${formatNumber(pending.keep)}. Você pode desfazer depois.`}
          confirmLabel="Reduzir e mover o conteúdo"
          danger={false}
          onClose={() => setPending(null)}
          onConfirm={() => {
            const r = apply(pending.patch);
            setPending(null);
            if (!r.ok) setMessage(`As colunas não foram alteradas: ${r.message}`);
          }}
        />
      )}
    </div>
  );
}
