import type { Doc } from "@nexhub/shared/site/doc";
import type { ApiClient } from "../../../api/client.ts";
import { docSchema } from "../api.ts";

/**
 * Corpo das prévias que não são de uma página (menu, cabeçalho e rodapé): a página inicial
 * **publicada**, ou um corpo vazio se ela não puder ser lida.
 */
export type Sample = { title: string; isHome: boolean; doc: Doc };

export const EMPTY_SAMPLE: Sample = {
  title: "Página de exemplo",
  isHome: false,
  doc: { format: 1, scope: "page", types: {}, nodes: [] },
};

const homeSchema = {
  parse(value: unknown): Sample {
    const page = (value as { page?: { title?: unknown; doc?: unknown } } | null)?.page;
    return { title: String(page?.title ?? ""), isHome: true, doc: docSchema.parse(page?.doc) };
  },
};

export function homeSample(api: ApiClient, signal: AbortSignal): Promise<Sample> {
  return api.get("/public/pages/home", homeSchema, { signal }).catch(() => EMPTY_SAMPLE);
}
