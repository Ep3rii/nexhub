/**
 * Entrega ao navegador um arquivo já baixado (`api.download`) como download, com o nome dado.
 * O endereço temporário é liberado logo depois do clique.
 */
export function saveFile(blob: Blob, fileName: string) {
  const href = URL.createObjectURL(blob);
  clickLink(href, fileName);
  // alguns navegadores leem o blob depois do clique: libera no próximo ciclo
  setTimeout(() => URL.revokeObjectURL(href), 0);
}

/**
 * Baixa direto do servidor, sem passar o arquivo pela memória da página (backups podem ter
 * vários GB). Quem chama confere antes, com uma requisição leve, que a API vai responder.
 */
export function saveUrl(href: string, fileName: string) {
  clickLink(href, fileName);
}

function clickLink(href: string, fileName: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = fileName;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.append(a);
  try {
    a.click();
  } finally {
    a.remove();
  }
}
