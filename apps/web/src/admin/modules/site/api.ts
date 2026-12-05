import {
  type GlobalDraft,
  type GlobalKey,
  type ImageListQuery,
  PAGE_STATUSES,
  type PageCreate,
  type PageDraft,
  type PageListQuery,
  type PreviewBody,
  REVIEW_STATES,
  type SectionCreate,
  type SectionPatch,
  SLUG_UNAVAILABLE_REASONS,
  type TemplateCreate,
  type TemplatePatch,
} from "@nexhub/shared/schemas/site";
import type { Doc } from "@nexhub/shared/site/doc";
import type { NavDoc, NavItemPublic } from "@nexhub/shared/site/nav";
import { type ThemeDoc, themeDocSchema } from "@nexhub/shared/site/theme";
import { unresolveDoc } from "@nexhub/shared/site/unresolve";
import { useMemo } from "react";
import { z } from "zod";
import type { ApiClient, RequestOptions } from "../../api/client.ts";
import { useSession } from "../../session.tsx";

/**
 * Cliente tipado das rotas `/site/*` do painel (T077; specs/002-site-builder/contracts/api.md).
 * Usa o cliente HTTP do painel (CSRF, `ApiError`, manutenção) e valida cada resposta com os
 * esquemas abaixo: uma resposta fora do formato vira `ApiError` `bad_response`, nunca dado
 * meio lido na tela. Os documentos de nós chegam migrados, validados e resolvidos pelo servidor
 * (contracts/api.md, "Documento resolvido"); aqui só se confere que são objetos. Ao enviar um
 * documento de volta (rascunho e pré-visualização), o cliente tira o que a resolução acrescentou
 * (`unresolveDoc`): o servidor só aceita o formato de gravação.
 */

// ------------------------------------------------------------------ peças comuns

const id = z.number().int().positive();
const version = z.number().int().min(1);
const isoDate = z.string().min(1);

/** Objeto JSON (sem copiar as chaves; o conteúdo já foi validado pelo servidor). */
function jsonObject<T>() {
  return z.custom<T>((v) => typeof v === "object" && v !== null && !Array.isArray(v), {
    message: "Documento inválido.",
  });
}

/** Documento de nós resolvido (página, cabeçalho, rodapé ou seção). */
export const docSchema = jsonObject<Doc>();
/** Documento do menu (`NavDoc`), como gravado no rascunho. */
export const navDocSchema = jsonObject<NavDoc>();
/** Itens do menu já resolvidos e filtrados para quem vê (como em `/public/chrome`). */
const navPublicSchema = z.array(jsonObject<NavItemPublic>());

const personSchema = z.object({ id, displayName: z.string() });
// Páginas e versões da semente (e de contas excluídas) não têm responsável nem autor: `null`.
export type Person = z.infer<typeof personSchema>;

/** Tema publicado entregue com o documento, usado pelo editor para conferir o contraste. */
export const themeRefSchema = z.object({ versionId: id, doc: themeDocSchema });
export type ThemeRef = z.infer<typeof themeRefSchema>;

const versionResponse = z.object({ version });
const createdResponse = z.object({ id, version });

function paged<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  });
}

/** Aviso do documento (link quebrado, link restrito, imagem inexistente, campo incompleto). */
export const DOC_WARNING_KINDS = ["broken_link", "restricted_link", "image_missing", "incomplete"] as const;
const docWarningSchema = z.object({
  path: z.string(),
  kind: z.string(),
  message: z.string().optional(),
});
export type DocWarningDto = z.infer<typeof docWarningSchema>;

/** Resposta de toda gravação de rascunho (manual ou automática; FR-017a, research R25). */
const draftSavedSchema = z.object({
  version,
  rev: z.number().int().min(1),
  savedAt: isoDate,
  warnings: z.array(docWarningSchema),
  theme: themeRefSchema.optional(),
});
export type DraftSaved = z.infer<typeof draftSavedSchema>;

const publishedSchema = z.object({ version, liveVersion: z.number().int().min(1) });
export type Published = z.infer<typeof publishedSchema>;

/** Lista de versões publicadas, da mais nova para a mais antiga (FR-021). */
const versionItemSchema = z.object({
  number: z.number().int().min(1),
  title: z.string().optional(),
  loginOnly: z.boolean().optional(),
  createdAt: isoDate,
  createdBy: personSchema.nullable(),
  live: z.boolean(),
});
export type VersionItem = z.infer<typeof versionItemSchema>;
const versionListSchema = z.object({ items: z.array(versionItemSchema) });

const restoredSchema = z.object({ version, rev: z.number().int().min(1) });

/** Contagens agregadas do que quem pede não pode ver (data-model, "Permissões"). */
const hiddenSchema = z.object({
  pages: z.number().int().nonnegative(),
  personalSections: z
    .union([
      z.number().int().nonnegative(),
      z.array(z.object({ owner: z.string(), count: z.number().int().nonnegative() })),
    ])
    .optional(),
});

// ------------------------------------------------------------------ páginas

export const pageStatusSchema = z.enum(PAGE_STATUSES);
export const reviewStateSchema = z.enum(REVIEW_STATES);

export const pageListItemSchema = z.object({
  id,
  slug: z.string(),
  title: z.string(),
  status: pageStatusSchema,
  review: reviewStateSchema,
  isHome: z.boolean(),
  loginOnly: z.boolean(),
  areaId: id.nullable(),
  /** `null` na página da semente (sem responsável) ou com a conta excluída. */
  owner: personSchema.nullable(),
  updatedAt: isoDate,
  publishedAt: isoDate.nullable(),
  liveVersion: z.number().int().nullable(),
});
export type PageListItem = z.infer<typeof pageListItemSchema>;
export const pageListSchema = paged(pageListItemSchema);
export type PageList = z.infer<typeof pageListSchema>;

export const reviewCountSchema = z.object({ pending: z.number().int().nonnegative() });

export const pageDetailSchema = z.object({
  id,
  slug: z.string(),
  slugLocked: z.boolean(),
  isHome: z.boolean(),
  areaId: id.nullable(),
  owner: personSchema.nullable(),
  draft: z.object({
    title: z.string(),
    loginOnly: z.boolean(),
    doc: docSchema,
    rev: z.number().int().min(1),
    savedAt: isoDate,
    savedBy: personSchema.nullable().optional(),
  }),
  live: z
    .object({
      number: z.number().int().min(1),
      rev: z.number().int().min(1),
      title: z.string(),
      loginOnly: z.boolean(),
      publishedAt: isoDate,
      publishedBy: personSchema.nullable().optional(),
    })
    .nullable(),
  review: z.object({
    state: reviewStateSchema,
    comment: z.string().nullable().optional(),
    submittedBy: personSchema.nullable().optional(),
    submittedAt: isoDate.nullable().optional(),
    reviewedBy: personSchema.nullable().optional(),
    reviewedAt: isoDate.nullable().optional(),
  }),
  warnings: z.array(docWarningSchema),
  theme: themeRefSchema,
  version,
});
export type PageDetail = z.infer<typeof pageDetailSchema>;

/** Quem aponta para a página (aviso antes de excluir ou despublicar, FR-024a). */
export const pageRefsSchema = z.object({
  total: z.number().int().nonnegative(),
  incoming: z.array(
    z.object({
      kind: z.enum(["nav", "header", "footer", "page"]),
      id: id.optional(),
      title: z.string().optional(),
      where: z.enum(["draft", "live"]),
      count: z.number().int().nonnegative(),
    }),
  ),
  hidden: z.object({ pages: z.number().int().nonnegative() }),
});
export type PageRefs = z.infer<typeof pageRefsSchema>;

export const pageVersionSchema = z.object({
  number: z.number().int().min(1),
  title: z.string(),
  loginOnly: z.boolean(),
  doc: docSchema,
  createdAt: isoDate,
  createdBy: personSchema.nullable(),
});
export type PageVersion = z.infer<typeof pageVersionSchema>;

export const slugAvailableSchema = z.object({
  available: z.boolean(),
  reason: z.enum(SLUG_UNAVAILABLE_REASONS).optional(),
});
export type SlugAvailable = z.infer<typeof slugAvailableSchema>;

const optionListSchema = z.object({ items: z.array(z.object({ id, name: z.string() })) });
export type AreaOption = z.infer<typeof optionListSchema>["items"][number];

export const pageOptionSchema = z.object({
  id,
  title: z.string(),
  slug: z.string(),
  status: pageStatusSchema,
  loginOnly: z.boolean(),
});
export type PageOption = z.infer<typeof pageOptionSchema>;
const pageOptionListSchema = z.object({ items: z.array(pageOptionSchema) });

// ------------------------------------------------------------------ pré-visualização

export const previewResponseSchema = z.object({
  doc: docSchema,
  nav: navPublicSchema,
  header: docSchema,
  footer: docSchema,
  theme: themeDocSchema,
  warnings: z.array(z.union([docWarningSchema, z.string()])),
});
export type PreviewResponse = z.infer<typeof previewResponseSchema>;

// ------------------------------------------------------------------ globais

export const globalDetailSchema = z.object({
  key: z.enum(["nav", "header", "footer", "theme"]),
  draft: z.object({ doc: jsonObject<Doc | NavDoc | ThemeDoc>(), rev: z.number().int().min(1) }),
  live: z
    .object({
      number: z.number().int().min(1),
      rev: z.number().int().min(1),
      doc: jsonObject<Doc | NavDoc | ThemeDoc>(),
      publishedAt: isoDate,
      publishedBy: personSchema.nullable().optional(),
    })
    .nullable(),
  warnings: z.array(docWarningSchema),
  theme: themeRefSchema.optional(),
  version,
});
export type GlobalDetail = z.infer<typeof globalDetailSchema>;

/** Problema de contraste (mesma forma de `fields` do `400 contrast_insufficient`; research R24). */
const contrastProblemSchema = z.object({
  doc: z.object({ kind: z.string(), id: id.optional(), title: z.string().optional() }).optional(),
  path: z.string(),
  ratio: z.number(),
  minimum: z.number(),
  foreground: z.string(),
  background: z.string(),
});
export const themeCheckResponseSchema = z.object({
  ok: z.boolean(),
  problems: z.array(contrastProblemSchema),
  hidden: hiddenSchema,
});
export type ThemeCheckResponse = z.infer<typeof themeCheckResponseSchema>;

const globalVersionSchema = z.object({
  number: z.number().int().min(1),
  doc: jsonObject<Doc | NavDoc | ThemeDoc>(),
  createdAt: isoDate,
  createdBy: personSchema,
});

// ------------------------------------------------------------------ seções salvas e modelos

export const sectionItemSchema = z.object({
  id,
  name: z.string(),
  description: z.string().nullable(),
  shared: z.boolean(),
  owner: personSchema,
  updatedAt: isoDate,
  nodeCount: z.number().int().nonnegative(),
});
export type SectionItem = z.infer<typeof sectionItemSchema>;
const sectionListSchema = z.object({ items: z.array(sectionItemSchema) });

export const sectionDetailSchema = z.object({
  id,
  name: z.string(),
  description: z.string().nullable(),
  shared: z.boolean(),
  doc: docSchema,
  theme: themeRefSchema,
  version,
});
export type SectionDetail = z.infer<typeof sectionDetailSchema>;

export const templateItemSchema = z.object({
  id,
  name: z.string(),
  description: z.string().nullable(),
  position: z.number().int(),
  updatedAt: isoDate,
});
export type TemplateItem = z.infer<typeof templateItemSchema>;
const templateListSchema = z.object({ items: z.array(templateItemSchema) });

export const templateDetailSchema = templateItemSchema.omit({ updatedAt: true }).extend({
  doc: docSchema,
  theme: themeRefSchema,
  version,
});
export type TemplateDetail = z.infer<typeof templateDetailSchema>;

// ------------------------------------------------------------------ imagens

export const imageItemSchema = z.object({
  id,
  src: z.string(),
  mime: z.string(),
  bytes: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  altDefault: z.string().nullable(),
  uploadedAt: isoDate,
  uploadedBy: personSchema.nullable(),
  usageCount: z.number().int().nonnegative(),
});
export type ImageItem = z.infer<typeof imageItemSchema>;

/** Lista paginada + `maxBytes`, o limite efetivo de envio (FR-016, research R11). */
export const imageListSchema = paged(imageItemSchema).extend({ maxBytes: z.number().int().positive() });
export type ImageList = z.infer<typeof imageListSchema>;

export const IMAGE_USAGE_KINDS = ["page", "nav", "header", "footer", "section", "template"] as const;
export const imageUsageSchema = z.object({
  kind: z.enum(IMAGE_USAGE_KINDS),
  id: id.optional(),
  title: z.string().optional(),
  where: z.enum(["draft", "live", "history", "saved"]),
});
export type ImageUsage = z.infer<typeof imageUsageSchema>;

export const imageDetailSchema = imageItemSchema.extend({
  usage: z.array(imageUsageSchema),
  hidden: hiddenSchema,
  version,
});
export type ImageDetail = z.infer<typeof imageDetailSchema>;

export const imageUploadedSchema = z.object({
  id,
  sha256: z.string(),
  src: z.string(),
  mime: z.string(),
  bytes: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  altDefault: z.string().nullable(),
  duplicate: z.boolean(),
});
export type ImageUploaded = z.infer<typeof imageUploadedSchema>;

// ------------------------------------------------------------------ cliente

type ListQuery<T> = Partial<T>;
type SignalOnly = Pick<RequestOptions, "signal">;
/** Gravação de rascunho: também com `keepalive` (salvamento ao fechar a aba, research R25). */
type SaveOptions = Pick<RequestOptions, "signal" | "keepalive">;

/** Cria o cliente do site sobre o cliente HTTP do painel. */
/** Corpo de alteração com `doc` opcional: o documento, se houver, volta ao formato de gravação. */
function withUnresolvedDoc<T extends { doc?: unknown }>(body: T): T {
  return body.doc === undefined ? body : { ...body, doc: unresolveDoc(body.doc) };
}

export function createSiteApi(api: ApiClient) {
  return {
    pages: {
      list: (q: ListQuery<PageListQuery> = {}, o?: SignalOnly) =>
        api.get("/site/pages", pageListSchema, { ...o, query: { ...q } }),
      /** Contador do menu "Aguardando publicação" (FR-020a). */
      reviewCount: (o?: SignalOnly) => api.get("/site/pages/review-count", reviewCountSchema, o),
      create: (body: PageCreate) => api.post("/site/pages", body, createdResponse),
      get: (pageId: number, o?: SignalOnly) => api.get(`/site/pages/${pageId}`, pageDetailSchema, o),
      /** `autosave: true` marca o salvamento automático (FR-017a). */
      saveDraft: (pageId: number, body: PageDraft, o?: SaveOptions) =>
        api.put(`/site/pages/${pageId}/draft`, { ...body, doc: unresolveDoc(body.doc) }, draftSavedSchema, o),
      submit: (pageId: number, v: number) =>
        api.post(`/site/pages/${pageId}/submit`, { version: v }, versionResponse),
      return: (pageId: number, comment: string, v: number) =>
        api.post(`/site/pages/${pageId}/return`, { comment, version: v }, versionResponse),
      /** Publica o rascunho pré-visualizado (`draftRev`; `409 rev_mismatch` se mudou). */
      publish: (pageId: number, v: number, draftRev: number) =>
        api.post(`/site/pages/${pageId}/publish`, { version: v, draftRev }, publishedSchema),
      unpublish: (pageId: number, v: number) =>
        api.post(`/site/pages/${pageId}/unpublish`, { version: v }, versionResponse),
      setHome: (pageId: number, v: number) =>
        api.post(`/site/pages/${pageId}/home`, { version: v }, versionResponse),
      remove: (pageId: number, v: number) => api.delete(`/site/pages/${pageId}`, { query: { version: v } }),
      refs: (pageId: number, o?: SignalOnly) => api.get(`/site/pages/${pageId}/refs`, pageRefsSchema, o),
      versions: (pageId: number, o?: SignalOnly) =>
        api.get(`/site/pages/${pageId}/versions`, versionListSchema, o),
      version: (pageId: number, n: number, o?: SignalOnly) =>
        api.get(`/site/pages/${pageId}/versions/${n}`, pageVersionSchema, o),
      restore: (pageId: number, n: number, v: number) =>
        api.post(`/site/pages/${pageId}/versions/${n}/restore`, { version: v }, restoredSchema),
    },
    /** Endereço livre? A sugestão a partir do título é feita no navegador (`slugify`). */
    slugAvailable: (slug: string, exceptId?: number, o?: SignalOnly) =>
      api.get("/site/slug-available", slugAvailableSchema, { ...o, query: { slug, exceptId } }),
    areaOptions: (o?: SignalOnly) => api.get("/site/area-options", optionListSchema, o),
    pageOptions: (q?: string, o?: SignalOnly) =>
      api.get("/site/page-options", pageOptionListSchema, { ...o, query: { q } }),
    /** Pré-visualização (FR-018): não grava nada; `as` padrão "visitante sem login". */
    preview: (body: Omit<PreviewBody, "as"> & { as?: PreviewBody["as"] }, o?: SignalOnly) =>
      api.post("/site/preview", { ...body, doc: unresolveDoc(body.doc) }, previewResponseSchema, o),
    globals: {
      get: (key: GlobalKey, o?: SignalOnly) => api.get(`/site/globals/${key}`, globalDetailSchema, o),
      saveDraft: (key: GlobalKey, body: GlobalDraft, o?: SaveOptions) =>
        api.put(`/site/globals/${key}/draft`, { ...body, doc: unresolveDoc(body.doc) }, draftSavedSchema, o),
      publish: (key: GlobalKey, v: number, draftRev: number) =>
        api.post(`/site/globals/${key}/publish`, { version: v, draftRev }, publishedSchema),
      /** "Verificar contraste" do tema, sem gravar nada. */
      checkTheme: (doc: ThemeDoc) => api.post("/site/globals/theme/check", { doc }, themeCheckResponseSchema),
      versions: (key: GlobalKey, o?: SignalOnly) =>
        api.get(`/site/globals/${key}/versions`, versionListSchema, o),
      version: (key: GlobalKey, n: number, o?: SignalOnly) =>
        api.get(`/site/globals/${key}/versions/${n}`, globalVersionSchema, o),
      restore: (key: GlobalKey, n: number, v: number) =>
        api.post(`/site/globals/${key}/versions/${n}/restore`, { version: v }, restoredSchema),
    },
    sections: {
      list: (q: { scope?: "mine" | "shared" | "all"; q?: string } = {}, o?: SignalOnly) =>
        api.get("/site/sections", sectionListSchema, { ...o, query: { ...q } }),
      get: (sectionId: number, o?: SignalOnly) =>
        api.get(`/site/sections/${sectionId}`, sectionDetailSchema, o),
      create: (body: SectionCreate) =>
        api.post("/site/sections", { ...body, doc: unresolveDoc(body.doc) }, createdResponse),
      update: (sectionId: number, body: SectionPatch) =>
        api.patch(`/site/sections/${sectionId}`, withUnresolvedDoc(body), versionResponse),
      remove: (sectionId: number, v: number) =>
        api.delete(`/site/sections/${sectionId}`, { query: { version: v } }),
    },
    templates: {
      list: (o?: SignalOnly) => api.get("/site/templates", templateListSchema, o),
      get: (templateId: number, o?: SignalOnly) =>
        api.get(`/site/templates/${templateId}`, templateDetailSchema, o),
      create: (body: TemplateCreate) =>
        api.post("/site/templates", { ...body, doc: unresolveDoc(body.doc) }, createdResponse),
      update: (templateId: number, body: TemplatePatch) =>
        api.patch(`/site/templates/${templateId}`, withUnresolvedDoc(body), versionResponse),
      remove: (templateId: number, v: number) =>
        api.delete(`/site/templates/${templateId}`, { query: { version: v } }),
    },
    images: {
      list: (q: ListQuery<ImageListQuery> = {}, o?: SignalOnly) =>
        api.get("/site/images", imageListSchema, { ...o, query: { ...q } }),
      get: (imageId: number, o?: SignalOnly) => api.get(`/site/images/${imageId}`, imageDetailSchema, o),
      /** Envia o arquivo como corpo bruto (`POST`, `application/octet-stream`). */
      upload: (file: Blob, o?: SignalOnly) => api.post("/site/images", file, imageUploadedSchema, o),
      setAlt: (imageId: number, altDefault: string | null, v: number) =>
        api.patch(`/site/images/${imageId}`, { altDefault, version: v }, versionResponse),
      remove: (imageId: number, v: number) =>
        api.delete(`/site/images/${imageId}`, { query: { version: v } }),
    },
  };
}

export type SiteApi = ReturnType<typeof createSiteApi>;

/** Cliente do site da sessão atual (mesma instância enquanto o cliente HTTP não muda). */
export function useSiteApi(): SiteApi {
  const { api } = useSession();
  return useMemo(() => createSiteApi(api), [api]);
}
