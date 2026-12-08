import { formatRatio } from "@nexhub/shared/i18n/format";
import type { PageStatus, ReviewState } from "@nexhub/shared/schemas/site";
import { ApiError } from "../../../api/client.ts";
import type { DocWarningDto, PageDetail, PageRefs } from "../api.ts";

/**
 * Textos em pt-BR das telas de páginas (T078, T093, T094): situação e revisão (FR-020b; data-model,
 * "Situação da página"), avisos do documento, referências (FR-024a) e problemas de conteúdo.
 */

export const STATUS_LABEL: Record<PageStatus, string> = {
  draft: "Rascunho",
  published: "Publicada",
  changed: "Com alterações não publicadas",
  unpublished: "Despublicada",
};

export const REVIEW_LABEL: Record<ReviewState, string> = {
  none: "Sem revisão",
  pending: "Em revisão",
  returned: "Devolvida",
};

/** Situação derivada do detalhe (mesma regra do servidor; data-model, "Situação da página"). */
export function statusOf(page: Pick<PageDetail, "live" | "draft" | "slugLocked">): PageStatus {
  if (page.live) return page.draft.rev === page.live.rev ? "published" : "changed";
  return page.slugLocked ? "unpublished" : "draft";
}

const WARNING_LABEL: Record<string, string> = {
  broken_link: "Link para uma página que não existe mais ou está despublicada",
  restricted_link: "Link para uma página somente com login numa página aberta a todos",
  image_missing: "Imagem não encontrada; escolha outra",
  incomplete: "Campo obrigatório vazio",
};

/** "Link para uma página… (nodes.0.props.link)": o caminho ajuda a achar o bloco no editor. */
export function warningText(w: DocWarningDto): string {
  const label = WARNING_LABEL[w.kind] ?? w.message ?? "Aviso no conteúdo";
  const detail = w.message && WARNING_LABEL[w.kind] && w.message !== label ? ` — ${w.message}` : "";
  return `${label}${detail} (${w.path})`;
}

/** Os avisos que impedem publicar (validação de publicação: completude e imagens). */
export function blocksPublish(w: DocWarningDto): boolean {
  return w.kind === "incomplete" || w.kind === "image_missing";
}

const REF_KIND: Record<PageRefs["incoming"][number]["kind"], string> = {
  nav: "Menu",
  header: "Cabeçalho",
  footer: "Rodapé",
  page: "Página",
};

/** "Menu (publicado): 2 links", "Página Contato (rascunho): 1 link". */
export function refText(r: PageRefs["incoming"][number]): string {
  const where = r.where === "live" ? "publicado" : "rascunho";
  const name = r.kind === "page" ? `Página ${r.title ?? `#${r.id ?? "?"}`}` : REF_KIND[r.kind];
  return `${name} (${r.kind === "page" && r.where === "live" ? "publicada" : where}): ${plural(r.count, "link", "links")}`;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Item de `fields` em lista das recusas de conteúdo (`content_invalid`, contraste…). */
interface Issue {
  path?: unknown;
  message?: unknown;
  ratio?: unknown;
  minimum?: unknown;
  foreground?: unknown;
  background?: unknown;
}

/**
 * Uma linha por problema: "nodes.0.props.alt: Informe o texto alternativo…" ou, no contraste,
 * "nodes.1: contraste 2,1:1 entre #777777 e #FFFFFF; o mínimo é 4,5:1".
 */
export function issueLines(issues: unknown[] | undefined): string[] {
  if (!issues) return [];
  const out: string[] = [];
  for (const raw of issues) {
    if (!raw || typeof raw !== "object") continue;
    const i = raw as Issue;
    const path = typeof i.path === "string" && i.path ? `${i.path}: ` : "";
    if (typeof i.ratio === "number" && typeof i.minimum === "number") {
      const pair =
        typeof i.foreground === "string" && typeof i.background === "string"
          ? ` entre ${i.foreground.toUpperCase()} e ${i.background.toUpperCase()}`
          : "";
      out.push(`${path}contraste ${formatRatio(i.ratio)}${pair}; o mínimo é ${formatRatio(i.minimum)}`);
    } else if (typeof i.message === "string" && i.message) {
      out.push(`${path}${i.message}`);
    } else if (path) {
      out.push(path.slice(0, -2));
    }
  }
  return out;
}

/** Endereço com id que não é número: mesma resposta de uma página que não existe. */
export function pageNotFound(): ApiError {
  return new ApiError({ status: 404, code: "not_found", message: "A página não foi encontrada." });
}
