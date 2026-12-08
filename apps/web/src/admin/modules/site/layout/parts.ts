/** Partes do layout montadas no construtor (US3, FR-025): o nome nas frases e o endereço no painel. */
export type LayoutTarget = "header" | "footer";

/** Nome no meio de uma frase (os dois são masculinos). */
export const LAYOUT_NAME: Record<LayoutTarget, string> = { header: "cabeçalho", footer: "rodapé" };

export const LAYOUT_PATH: Record<LayoutTarget, string> = {
  header: "/admin/site/layout/cabecalho",
  footer: "/admin/site/layout/rodape",
};
