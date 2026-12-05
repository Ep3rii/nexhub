/**
 * Folhas de estilo geradas no casco público (T107; research R4, R16; contracts/api.md, "Arquivos
 * públicos fora de `/api`").
 *
 * Cada escopo (`theme`, `header`, `footer`, `page`) tem no máximo um `<link rel="stylesheet">` em
 * `<head>`, marcado com `data-nx-sheet`. Trocar a folha de um escopo cria o `<link>` novo e só
 * remove o antigo quando o novo carregou (ou falhou), ou depois de **1,5 s**, o que vier
 * primeiro: quem exibe o conteúdo espera a promessa antes de trocar a tela, então a página nova
 * não aparece sem estilo e a antiga não perde o dela no meio da troca.
 *
 * Só endereços no formato do servidor (`/site-css/<escopo>-<id>-<hash>.css`) são aceitos; os
 * outros são ignorados. Nada de estilo inline: o `<link>` é same-origin (`style-src 'self'`).
 * A folha da página restrita é removida ao sair (`removeSheet("page")`), para não ficar no DOM.
 */

export type SheetScope = "theme" | "header" | "footer" | "page";

/** Prazo máximo para esperar a folha nova antes de trocar o conteúdo. */
export const SHEET_TIMEOUT_MS = 1500;

/** Mesmo padrão de nome validado pelo servidor. */
const SHEET_HREF = /^\/site-css\/(page|header|footer|theme)-[0-9]{1,12}-[0-9a-f]{16}\.css$/;

/** `true` se o endereço é de uma folha gerada do escopo pedido. */
export function isSheetHref(scope: SheetScope, href: unknown): href is string {
  if (typeof href !== "string") return false;
  const m = SHEET_HREF.exec(href);
  return m !== null && m[1] === scope;
}

const selector = (scope: SheetScope) => `link[data-nx-sheet="${scope}"]`;

function linksOf(scope: SheetScope, doc: Document): HTMLLinkElement[] {
  return [...doc.head.querySelectorAll<HTMLLinkElement>(selector(scope))];
}

/** Endereço atual (o `<link>` mais recente) de um escopo, ou `null`. */
export function currentSheet(scope: SheetScope, doc: Document = document): string | null {
  const links = linksOf(scope, doc);
  return links.at(-1)?.getAttribute("href") ?? null;
}

/**
 * Troca a folha de um escopo. Resolve quando a folha nova carregou ou falhou, ou depois de
 * `SHEET_TIMEOUT_MS`; endereço igual ao atual resolve na hora. `null` (ou endereço inválido)
 * remove a folha do escopo.
 */
export function swapSheet(
  scope: SheetScope,
  href: string | null,
  doc: Document = document,
  timeoutMs = SHEET_TIMEOUT_MS,
): Promise<void> {
  if (!isSheetHref(scope, href)) {
    removeSheet(scope, doc);
    return Promise.resolve();
  }
  const existing = linksOf(scope, doc);
  const last = existing.at(-1);
  if (last && last.getAttribute("href") === href) {
    for (const l of existing.slice(0, -1)) l.remove();
    return Promise.resolve();
  }
  const link = doc.createElement("link");
  link.rel = "stylesheet";
  link.dataset.nxSheet = scope;
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      link.removeEventListener("load", finish);
      link.removeEventListener("error", finish);
      // só os `<link>` que existiam antes saem: outra troca mais nova pode ter começado
      for (const old of existing) if (old !== link) old.remove();
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    link.addEventListener("load", finish);
    link.addEventListener("error", finish);
    link.href = href;
    doc.head.append(link);
  });
}

/** Remove a folha de um escopo (ex.: a da página restrita, ao sair). */
export function removeSheet(scope: SheetScope, doc: Document = document): void {
  for (const l of linksOf(scope, doc)) l.remove();
}
