import type { Params } from "../../../../router/index.ts";
import { EditorScreen } from "../editor/index.tsx";

/**
 * Cabeçalho e rodapé no mesmo construtor das páginas (T117; FR-025):
 * `#/admin/site/layout/cabecalho/editar` e `#/admin/site/layout/rodape/editar`.
 */
export function HeaderEditorScreen({ params }: { params: Params }) {
  return <EditorScreen target="header" params={params} />;
}

export function FooterEditorScreen({ params }: { params: Params }) {
  return <EditorScreen target="footer" params={params} />;
}
