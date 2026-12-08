/**
 * Larguras da pré-visualização (FR-010b; research R22, "Prévia responsiva"): celular, tablet e
 * computador. A largura é uma **classe** do contêiner `.nx-site` (consulta de contêiner `nx`),
 * nunca `style`: blocos e folhas geradas respondem à largura do contêiner, então a prévia mostra
 * o que o site mostra naquela largura. As três caem nas faixas de contracts/blocks.md, "Estilo"
 * (celular < 640 px, tablet 640–1023 px, computador ≥ 1024 px).
 */

export const PREVIEW_WIDTHS = [
  { key: "mobile", label: "Celular (390 px)", px: 390, className: "w-[390px]" },
  { key: "tablet", label: "Tablet (768 px)", px: 768, className: "w-[768px]" },
  { key: "desktop", label: "Computador (1280 px)", px: 1280, className: "w-[1280px]" },
] as const;

export type PreviewWidth = (typeof PREVIEW_WIDTHS)[number]["key"];

/** Largura inicial: a do computador, a mais comum entre quem edita. */
export const DEFAULT_PREVIEW_WIDTH: PreviewWidth = "desktop";

/** Classe de largura de uma opção (desconhecida vira a do computador). */
export function widthClass(key: PreviewWidth): string {
  return (PREVIEW_WIDTHS.find((w) => w.key === key) ?? PREVIEW_WIDTHS[2]).className;
}
