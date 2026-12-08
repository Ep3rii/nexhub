/**
 * Pré-visualização (T091; FR-018): a vista reaproveitável (editor, menu, layout e histórico), a
 * tela da página e o registro do `draftRev` pré-visualizado que "Publicar" envia.
 */

export { type PreviewAs, type PreviewGlobals, PreviewView, type PreviewViewProps } from "./PreviewView.tsx";
export {
  clearPreviewedRevs,
  forgetPreviewedRev,
  type PreviewedKey,
  pageKey,
  previewedRev,
  rememberPreviewedRev,
  usePreviewedRev,
} from "./previewed-rev.ts";
export { DEFAULT_PREVIEW_WIDTH, PREVIEW_WIDTHS, type PreviewWidth, widthClass } from "./widths.ts";
