/**
 * Aviso de que o contador "Aguardando publicação" mudou (T077). As telas que enviam, devolvem,
 * publicam ou excluem páginas chamam `notifyReviewCountChanged()`; o contador do menu escuta o
 * evento e busca `GET /site/pages/review-count` de novo. Sem JSX nem Zod: importar este módulo não
 * carrega o chunk do site.
 */
export const REVIEW_COUNT_EVENT = "nexhub:site-review-count";

export function notifyReviewCountChanged(): void {
  window.dispatchEvent(new Event(REVIEW_COUNT_EVENT));
}
