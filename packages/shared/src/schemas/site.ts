import { z } from "zod";
import { isSlugFormat, SLUG_MAX_LENGTH, SLUG_MIN_LENGTH, slugMessage } from "../site/slug.ts";
import { themeDocSchema } from "../site/theme.ts";
import { paginationQuerySchema, versionSchema } from "./common.ts";

// Corpos e consultas das rotas do site (T032; specs/002-site-builder/contracts/api.md, data-model.md
// módulo `site`). O documento de nós NÃO é validado aqui: o Zod só exige um objeto JSON, e o
// `content.ts` do servidor faz a migração e a validação (lista fechada, limites, contraste), que
// respondem com `content_invalid`, `content_limits`, `section_root` e o caminho do nó (SC-007).

const id = z.number().int().positive();
const queryId = z.coerce.number().int().positive();

/** Texto opcional: vazio (só espaços) vira `null`. */
function optionalText(max: number) {
  return z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(max, `Use no máximo ${max} caracteres.`).nullable(),
  );
}

// ------------------------------------------------------------------ campos

/**
 * Documento enviado pelo editor (nós, `NavDoc` ou `ThemeDoc`, conforme a rota). Só confere que é
 * um objeto JSON e o repassa **sem copiar** (um `z.record` copiaria as chaves, e uma chave
 * `__proto__` trocaria o protótipo da cópia); o resto é do `content.ts`.
 */
export const docBodySchema = z.custom<Record<string, unknown>>(
  (v) => typeof v === "object" && v !== null && !Array.isArray(v),
  { message: "Envie o documento." },
);

/** data-model.md `site_pages.draft_title`: 1–120. */
export const pageTitleSchema = z
  .string()
  .trim()
  .min(1, "Informe o título.")
  .max(120, "Use no máximo 120 caracteres.");

/**
 * data-model.md `site_pages.slug`: o formato do `slug.ts` (o mesmo CHECK da tabela). As palavras
 * reservadas e a unicidade ficam no serviço, que responde com `slug_reserved` e `slug_taken`.
 */
export const pageSlugSchema = z
  .string()
  .trim()
  .min(SLUG_MIN_LENGTH, slugMessage("format"))
  .max(SLUG_MAX_LENGTH, slugMessage("format"))
  .refine(isSlugFormat, slugMessage("format"));

/** data-model.md `site_pages.draft_login_only` (0/1 no banco). */
export const loginOnlySchema = z.boolean();

/** Área de permissão da página (`site_pages.area_id`); `null` = sem área. Validada no serviço. */
export const pageAreaIdSchema = id.nullable();

/** `site_pages.draft_rev`: começa em 1. */
export const draftRevSchema = z.number().int().min(1);

/** Id da versão publicada do tema que o editor tem (research R25). */
export const themeVersionIdSchema = id;

/** data-model.md `site_pages.review_comment`: 1–500. */
export const reviewCommentSchema = z
  .string()
  .trim()
  .min(1, "Escreva o comentário para quem editou.")
  .max(500, "Use no máximo 500 caracteres.");

/** data-model.md `site_sections.name` e `site_templates.name`: 1–80. */
export const savedNameSchema = z
  .string()
  .trim()
  .min(1, "Informe o nome.")
  .max(80, "Use no máximo 80 caracteres.");

/** data-model.md `site_sections.description` e `site_templates.description`: até 300. */
export const savedDescriptionSchema = optionalText(300);

/** data-model.md `site_templates.position`. */
export const templatePositionSchema = z.number().int().min(0).max(1_000_000);

/** data-model.md `site_images.alt_default`: até 300; vazio vira `null`. */
export const imageAltDefaultSchema = optionalText(300);

// ------------------------------------------------------------------ comuns

/** `{ version }`: enviar, despublicar, tornar inicial e restaurar. */
export const versionBodySchema = z.object({ version: versionSchema }).strict();
export type VersionBody = z.infer<typeof versionBodySchema>;

/** `?version=` das exclusões. */
export const versionQuerySchema = z.object({ version: z.coerce.number().int().min(1) });
export type VersionQuery = z.infer<typeof versionQuerySchema>;

/** `{ version, draftRev }`: publicar página ou global (`409 rev_mismatch`). */
export const publishBodySchema = z.object({ version: versionSchema, draftRev: draftRevSchema }).strict();
export type PublishBody = z.infer<typeof publishBodySchema>;

/** `:n` das rotas de versões. */
export const versionNumberParamSchema = z.coerce.number().int().min(1);

// ------------------------------------------------------------------ páginas

export const PAGE_STATUSES = ["draft", "published", "changed", "unpublished"] as const;
export const pageStatusSchema = z.enum(PAGE_STATUSES);
export type PageStatus = z.infer<typeof pageStatusSchema>;

/** data-model.md `site_pages.review_state`. */
export const REVIEW_STATES = ["none", "pending", "returned"] as const;
export const reviewStateSchema = z.enum(REVIEW_STATES);
export type ReviewState = z.infer<typeof reviewStateSchema>;

export const pageListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  status: pageStatusSchema.optional(),
  review: reviewStateSchema.optional(),
  areaId: queryId.optional(),
});
export type PageListQuery = z.infer<typeof pageListQuerySchema>;

/** `POST /site/pages`. Sem `templateId`, o documento nasce vazio. */
export const pageCreateSchema = z
  .object({
    title: pageTitleSchema,
    slug: pageSlugSchema,
    areaId: pageAreaIdSchema.optional(),
    templateId: id.optional(),
  })
  .strict();
export type PageCreate = z.infer<typeof pageCreateSchema>;

/** `PUT /site/pages/:id/draft` (manual ou automático, FR-017a). */
export const pageDraftSchema = z
  .object({
    title: pageTitleSchema,
    slug: pageSlugSchema.optional(),
    loginOnly: loginOnlySchema,
    areaId: pageAreaIdSchema.optional(),
    doc: docBodySchema,
    version: versionSchema,
    autosave: z.boolean().optional(),
    themeVersionId: themeVersionIdSchema.optional(),
  })
  .strict();
export type PageDraft = z.infer<typeof pageDraftSchema>;

/** `POST /site/pages/:id/submit`. */
export const pageSubmitSchema = versionBodySchema;

/** `POST /site/pages/:id/return`. */
export const pageReturnSchema = z.object({ comment: reviewCommentSchema, version: versionSchema }).strict();
export type PageReturn = z.infer<typeof pageReturnSchema>;

/** `POST /site/pages/:id/publish`. */
export const pagePublishSchema = publishBodySchema;

/** `POST /site/pages/:id/unpublish`, `…/home` e `…/versions/:n/restore`. */
export const pageUnpublishSchema = versionBodySchema;
export const pageSetHomeSchema = versionBodySchema;
export const restoreBodySchema = versionBodySchema;

/** `GET /site/slug-available`: o formato é conferido pela rota (`reason: "format"`), não aqui. */
export const slugAvailableQuerySchema = z.object({
  slug: z.string().max(200),
  exceptId: queryId.optional(),
});
export type SlugAvailableQuery = z.infer<typeof slugAvailableQuerySchema>;

export const SLUG_UNAVAILABLE_REASONS = ["slug_taken", "slug_reserved", "format"] as const;
export const slugAvailableResponseSchema = z.object({
  available: z.boolean(),
  reason: z.enum(SLUG_UNAVAILABLE_REASONS).optional(),
});
export type SlugAvailableResponse = z.infer<typeof slugAvailableResponseSchema>;

/** `GET /site/page-options?q=`. */
export const pageOptionsQuerySchema = z.object({ q: z.string().trim().max(120).optional() });
export type PageOptionsQuery = z.infer<typeof pageOptionsQuerySchema>;

// ------------------------------------------------------------------ globais

export const GLOBAL_KEYS = ["nav", "header", "footer", "theme"] as const;
export const globalKeySchema = z.enum(GLOBAL_KEYS);
export type GlobalKey = z.infer<typeof globalKeySchema>;

/** `PUT /site/globals/:key/draft`: `NavDoc`, documento de nós ou `ThemeDoc`, conforme a chave. */
export const globalDraftSchema = z
  .object({
    doc: docBodySchema,
    version: versionSchema,
    autosave: z.boolean().optional(),
    themeVersionId: themeVersionIdSchema.optional(),
  })
  .strict();
export type GlobalDraft = z.infer<typeof globalDraftSchema>;

/** `POST /site/globals/:key/publish`. */
export const globalPublishSchema = publishBodySchema;

/** `POST /site/globals/theme/check` ("Verificar contraste"). */
export const themeCheckSchema = z.object({ doc: themeDocSchema }).strict();
export type ThemeCheck = z.infer<typeof themeCheckSchema>;

// ------------------------------------------------------------------ pré-visualização

export const PREVIEW_TARGETS = ["page", "header", "footer", "theme"] as const;
export const PREVIEW_GLOBALS = ["draft", "live"] as const;
export const PREVIEW_AS = ["anonymous", "login"] as const;

/** `POST /site/preview` (FR-018): não grava nada. */
export const previewSchema = z
  .object({
    target: z.enum(PREVIEW_TARGETS),
    doc: docBodySchema,
    globals: z.enum(PREVIEW_GLOBALS),
    as: z.enum(PREVIEW_AS).default("anonymous"),
  })
  .strict();
export type PreviewBody = z.infer<typeof previewSchema>;

// ------------------------------------------------------------------ seções salvas

export const SECTION_SCOPES = ["mine", "shared", "all"] as const;

export const sectionListQuerySchema = z.object({
  scope: z.enum(SECTION_SCOPES).default("all"),
  q: z.string().trim().max(80).optional(),
});
export type SectionListQuery = z.infer<typeof sectionListQuerySchema>;

/** `POST /site/sections` (data-model.md `site_sections.name`, `.description`, `.shared`). */
export const sectionCreateSchema = z
  .object({
    name: savedNameSchema,
    description: savedDescriptionSchema.optional(),
    shared: z.boolean().optional(),
    doc: docBodySchema,
  })
  .strict();
export type SectionCreate = z.infer<typeof sectionCreateSchema>;

/** `PATCH /site/sections/:id`. */
export const sectionPatchSchema = z
  .object({
    name: savedNameSchema.optional(),
    description: savedDescriptionSchema.optional(),
    shared: z.boolean().optional(),
    doc: docBodySchema.optional(),
    version: versionSchema,
  })
  .strict();
export type SectionPatch = z.infer<typeof sectionPatchSchema>;

// ------------------------------------------------------------------ modelos de página

/** `POST /site/templates` (data-model.md `site_templates.name`, `.description`). */
export const templateCreateSchema = z
  .object({
    name: savedNameSchema,
    description: savedDescriptionSchema.optional(),
    doc: docBodySchema,
  })
  .strict();
export type TemplateCreate = z.infer<typeof templateCreateSchema>;

/** `PATCH /site/templates/:id` (data-model.md `site_templates.position`). */
export const templatePatchSchema = z
  .object({
    name: savedNameSchema.optional(),
    description: savedDescriptionSchema.optional(),
    position: templatePositionSchema.optional(),
    doc: docBodySchema.optional(),
    version: versionSchema,
  })
  .strict();
export type TemplatePatch = z.infer<typeof templatePatchSchema>;

// ------------------------------------------------------------------ imagens

export const imageListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(300).optional(),
});
export type ImageListQuery = z.infer<typeof imageListQuerySchema>;

/** `PATCH /site/images/:id` (data-model.md `site_images.alt_default`). */
export const imagePatchSchema = z
  .object({ altDefault: imageAltDefaultSchema, version: versionSchema })
  .strict();
export type ImagePatch = z.infer<typeof imagePatchSchema>;
