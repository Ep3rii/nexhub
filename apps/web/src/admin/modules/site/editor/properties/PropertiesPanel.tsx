import type { Palette } from "@nexhub/shared/site/style/contrast";
import { find } from "@nexhub/shared/site/tree";
import { Tabs } from "radix-ui";
import { useId } from "react";
import { editorBlockFor } from "../blocks/index.ts";
import { useEditor } from "../model/EditorModel.tsx";
import { AppearanceTab } from "./AppearanceTab.tsx";
import { ContentTab } from "./ContentTab.tsx";
import { ScreenTab } from "./ScreenTab.tsx";

/**
 * Painel de propriedades do nó selecionado (T087; research R22, "Painel de propriedades"): abas
 * "Conteúdo" (props do tipo, `editorBlocks`), "Aparência" (`style`, R23) e "Tamanho de tela"
 * (`responsive` e, na seção, empilhar e ordem das colunas). Os campos ficam montados por nó
 * (`key`): trocar a seleção descarta rascunhos locais de outro bloco. A paleta do tema (publicado
 * ou em rascunho, a mesma do modelo) dá as amostras e o contraste exibido nos campos de cor.
 */

const trigger =
  "min-h-10 rounded-t-md border-b-2 border-transparent px-3 py-2 text-sm font-medium text-ink-800 " +
  "hover:bg-ink-100 data-[state=active]:border-brand-700 data-[state=active]:text-ink-900";

export function PropertiesPanel({ palette }: { palette: Palette }) {
  const { state } = useEditor();
  const headingId = useId();
  const id = state.selection;
  const node = id === null ? undefined : find(state.doc, id)?.node;
  const def = node ? editorBlockFor(node.type) : undefined;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-base font-semibold text-ink-900">
        {def ? `Propriedades: ${def.label}` : "Propriedades"}
      </h2>
      {!node || !def ? (
        <p className="text-sm text-ink-700">Selecione um bloco no canvas ou na Estrutura para editar.</p>
      ) : (
        <Tabs.Root key={node.id} defaultValue="content" className="flex flex-col gap-3">
          <Tabs.List
            aria-label={`Propriedades do bloco ${def.label}`}
            className="flex flex-wrap gap-1 border-b border-ink-300"
          >
            <Tabs.Trigger value="content" className={trigger}>
              Conteúdo
            </Tabs.Trigger>
            <Tabs.Trigger value="appearance" className={trigger}>
              Aparência
            </Tabs.Trigger>
            <Tabs.Trigger value="screen" className={trigger}>
              Tamanho de tela
            </Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="content">
            <ContentTab node={node} />
          </Tabs.Content>
          <Tabs.Content value="appearance">
            <AppearanceTab node={node} palette={palette} />
          </Tabs.Content>
          <Tabs.Content value="screen">
            <ScreenTab node={node} />
          </Tabs.Content>
        </Tabs.Root>
      )}
    </section>
  );
}
