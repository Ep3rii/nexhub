import { type MouseEvent, type ReactNode, useCallback, useMemo, useRef } from "react";
import { type RenderContext, type RenderedNode, renderDoc } from "../../../../../site/render/renderDoc.tsx";
import { cn } from "../../../../../ui/cn.ts";
import { useEditor } from "../model/EditorModel.tsx";
import { CanvasContext, type CanvasContextValue } from "./CanvasContext.ts";
import { CanvasStyles } from "./CanvasStyles.tsx";
import { frameSelector, NodeFrame } from "./NodeFrame.tsx";
import { SlotZone } from "./SlotZone.tsx";
import { CANVAS_WIDTH_CLASS, CANVAS_WIDTH_LABEL, CANVAS_WIDTH_PX, type CanvasWidth } from "./widths.ts";

/**
 * Canvas do editor (research R3, R4, R22): o documento do modelo exibido pelo **mesmo**
 * `renderDoc` do site, com o gancho do editor: `wrapNode` envolve cada nó na moldura
 * (`NodeFrame`) e `renderSlot` monta cada lista de filhos numa zona de soltura (`SlotZone`).
 *
 * - Sem iframe: o canvas é um `.nx-site` (contêiner de consulta `nx`) dentro do painel, com a
 *   classe de largura da prévia (Celular 390, Tablet 768, Computador 1280); a aparência vem da
 *   folha gerada no navegador num único `<style nonce>` (`CanvasStyles`).
 * - O documento só é percorrido de novo quando muda (memorizado por identidade); seleção e
 *   largura chegam às molduras pelo contexto.
 * - Links do conteúdo não navegam dentro do canvas (o clique só seleciona o bloco).
 * - Precisa estar dentro do `EditorModelProvider`, do `EditorAnnouncer` e do `DndRoot`
 *   (`<DndRoot {...useEditorDnd()}>`).
 */
export interface CanvasProps {
  /** Largura da prévia. */
  width: CanvasWidth;
  /** Tema do rascunho ou publicado (`ThemeDoc`; revalidado pelo gerador). */
  theme: unknown;
  /** Nome do site (bloco `SiteLogo`). */
  siteName: string;
  className?: string;
}

const wrapNode = (node: RenderedNode, rendered: ReactNode) => <NodeFrame node={node}>{rendered}</NodeFrame>;
const renderSlot = (parentId: string | null, rendered: ReactNode[]) => (
  <SlotZone parentId={parentId}>{rendered}</SlotZone>
);

/** Blocos com dados aparecem como para um visitante sem login, com os controles desligados. */
const PANEL = { editing: true, anonymous: true };

/** Põe o foco num elemento depois da próxima pintura (o nó pode ter sido recriado). */
function afterPaint(fn: () => void) {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(fn);
  else setTimeout(fn, 0);
}

export function Canvas({ width, theme, siteName, className }: CanvasProps) {
  const { state } = useEditor();
  const doc = state.doc;
  const root = useRef<HTMLDivElement>(null);

  const focusNode = useCallback((id: string) => {
    afterPaint(() => root.current?.querySelector<HTMLElement>(frameSelector(id))?.focus());
  }, []);

  const canvasCtx = useMemo<CanvasContextValue>(() => ({ width, focusNode }), [width, focusNode]);
  const renderCtx = useMemo<RenderContext>(
    () => ({ siteName, wrapNode, renderSlot, panel: PANEL }),
    [siteName],
  );
  const content = useMemo(() => renderDoc(doc, renderCtx), [doc, renderCtx]);

  // O clique num link do conteúdo seleciona o bloco, mas não sai do editor.
  const stopLinks = useCallback((event: MouseEvent) => {
    if ((event.target as Element | null)?.closest?.("a[href]")) event.preventDefault();
  }, []);

  return (
    <CanvasContext value={canvasCtx}>
      <section
        aria-label={`Área de edição (${CANVAS_WIDTH_LABEL[width]}, ${CANVAS_WIDTH_PX[width]} px)`}
        className={cn("overflow-auto bg-ink-100 p-4", className)}
      >
        <div
          ref={root}
          data-canvas=""
          data-canvas-width={width}
          className={cn(
            "nx-site mx-auto min-h-full shrink-0 bg-[var(--nx-c-surface)] text-[var(--nx-c-text)] shadow-sm",
            CANVAS_WIDTH_CLASS[width],
          )}
          onClickCapture={stopLinks}
        >
          <CanvasStyles doc={doc} theme={theme} />
          {content}
        </div>
      </section>
    </CanvasContext>
  );
}
