import type { PublicDepartment, PublicSystem } from "./directory-public.ts";

/**
 * Busca do bloco Diretório no navegador (FR-028, SC-004; research R17). Módulo puro e sem Zod,
 * liberado para o casco público. Procura só no que o servidor enviou, então os campos ocultos
 * para quem vê nunca entram na busca (FR-030).
 */

/** Sem acentos, em minúsculas e com os espaços repetidos reduzidos a um. */
export function normalizeSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Termo que parece telefone: também é comparado só pelos dígitos ("33334444" acha "3333-4444"). */
const PHONE_TERM = /^[+0-9 ()-]+$/;
const PHONE_MIN_DIGITS = 3;
const digitsOf = (text: string) => text.replace(/[^0-9]/g, "");

/**
 * Itens que contêm o termo, na ordem recebida; termo vazio devolve todos. O horário, a URL e os
 * nomes de itens vinculados ficam fora: trariam resultados sem relação com o que foi digitado.
 */
export function searchDirectory<D extends PublicDepartment, S extends PublicSystem>(
  items: { departments: readonly D[]; systems: readonly S[] },
  term: string,
): { departments: D[]; systems: S[] } {
  const wanted = normalizeSearch(term);
  if (wanted === "") return { departments: [...items.departments], systems: [...items.systems] };
  const digits = PHONE_TERM.test(wanted) ? digitsOf(wanted) : "";
  const has = (value: string | undefined) => value !== undefined && normalizeSearch(value).includes(wanted);
  const hasPhone = (phone: string | undefined) =>
    has(phone) ||
    (phone !== undefined && digits.length >= PHONE_MIN_DIGITS && digitsOf(phone).includes(digits));
  return {
    departments: items.departments.filter(
      (d) =>
        has(d.name) ||
        has(d.acronym) ||
        has(d.extension) ||
        hasPhone(d.phone) ||
        has(d.email) ||
        has(d.location) ||
        has(d.manager),
    ),
    systems: items.systems.filter((s) => has(s.name) || has(s.description)),
  };
}
