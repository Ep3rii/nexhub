import { setNonce } from "get-nonce";

/**
 * Nonce da CSP desta página. O build do Vite (`html.cspNonce`) grava
 * `<meta property="csp-nonce" nonce="…">` no index.html, e o servidor troca o marcador pelo
 * nonce da resposta (apps/server/src/core/http/static.ts). Lido pela propriedade `.nonce`: o
 * navegador esconde o valor do atributo depois de carregar a página.
 */
let current: string | undefined;

/** Marcador do build, presente sem troca só no servidor de desenvolvimento do Vite (sem CSP). */
const PLACEHOLDER = "__NEXHUB_CSP_NONCE__";

export function initCspNonce(doc: Document = document): string | undefined {
  const meta = doc.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]');
  const value = meta?.nonce || meta?.getAttribute("nonce") || undefined;
  current = value && value !== PLACEHOLDER ? value : undefined;
  // Radix (react-remove-scroll) injeta `<style>` com o nonce obtido por `get-nonce`.
  if (current) setNonce(current);
  return current;
}

/** Para componentes que recebem o nonce por prop (ex.: `Select.Viewport` da Radix). */
export function cspNonce(): string | undefined {
  return current;
}
