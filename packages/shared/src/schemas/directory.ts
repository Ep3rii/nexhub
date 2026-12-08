import { z } from "zod";
import { EMAIL_MAX_LENGTH, isEmail, isSafeHttpUrl, URL_MAX_LENGTH } from "../site/link-check.ts";
import { hasForbiddenChars } from "../site/text.ts";
import { pageSchema, paginationQuerySchema, versionSchema } from "./common.ts";

// Diretório (T126; specs/002-site-builder/contracts/api.md, "Diretório"; data-model.md, módulo
// `directory`): corpos, consultas e respostas das rotas `/directory/*`. Os mesmos campos servem ao
// formulário do painel e ao CSV. Unicidade, tipo da categoria, ciclos e área ficam no serviço.

const id = z.number().int().positive();
const queryId = z.coerce.number().int().positive();

const SINGLE_LINE = "Use uma linha só, sem caracteres de controle.";

/** Texto de uma linha, sem espaços nas pontas e em NFC; recusa os mesmos caracteres dos textos do site. */
function lineText(max: number) {
  return z
    .string()
    .trim()
    .normalize("NFC")
    .max(max, `Use no máximo ${max} caracteres.`)
    .refine((v) => !hasForbiddenChars(v), SINGLE_LINE);
}

/** Campo opcional: vazio (só espaços) vira `null`. */
function orNull<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable());
}

// ------------------------------------------------------------------ campos

export const DIRECTORY_KINDS = ["department", "system"] as const;
/** data-model.md `directory_categories.kind`. */
export const directoryKindSchema = z.enum(DIRECTORY_KINDS);
export type DirectoryKind = z.infer<typeof directoryKindSchema>;

/** data-model.md `directory_categories.name`: 1–80, único no tipo sem diferenciar maiúsculas. */
export const directoryCategoryNameSchema = lineText(80).min(1, "Informe o nome.");

/** data-model.md `directory_departments.name` e `directory_systems.name`: 1–120. */
export const directoryNameSchema = lineText(120).min(1, "Informe o nome.");

/** data-model.md `directory_departments.acronym`: 1–20; letras, números, `-`, `.` e `/`. */
export const departmentAcronymSchema = lineText(20)
  .min(1, "Informe a sigla.")
  .regex(/^[\p{L}0-9./-]*$/u, "Use só letras, números, hífen, ponto e barra.");

/** data-model.md `directory_departments.phone`: até 40; `[+0-9 ()-]`. */
export const departmentPhoneSchema = orNull(
  lineText(40).regex(/^[+0-9 ()-]+$/, "Use só números, espaços, parênteses, hífen e +."),
);

/** data-model.md `directory_departments.extension`: até 20; dígitos, espaço, `/`, `,` e `-`. */
export const departmentExtensionSchema = orNull(
  lineText(20).regex(/^[0-9 /,-]+$/, "Use só números, espaços, barra, vírgula e hífen."),
);

/** data-model.md `directory_departments.email`: a mesma conferência do `mailto:` do site. */
export const departmentEmailSchema = orNull(lineText(EMAIL_MAX_LENGTH).refine(isEmail, "E-mail inválido."));

export const departmentLocationSchema = orNull(lineText(200));
export const departmentHoursSchema = orNull(lineText(200));
export const departmentManagerSchema = orNull(lineText(120));

/** data-model.md `directory_systems.url`: a mesma conferência do `linkSchema` `url`. */
export const systemUrlSchema = z
  .string()
  .trim()
  .min(1, "Informe o endereço.")
  .max(URL_MAX_LENGTH, `Use no máximo ${URL_MAX_LENGTH} caracteres.`)
  .refine(isSafeHttpUrl, "Informe um endereço completo começando por http:// ou https://.");

/** data-model.md `directory_systems.description`: até 500; texto simples. */
export const systemDescriptionSchema = orNull(lineText(500));

export const DIRECTORY_POSITION_MAX = 9999;
/** data-model.md `position`: 0–9999. */
export const directoryPositionSchema = z
  .number("Informe um número.")
  .int("Use um número inteiro.")
  .min(0, "Use um número de 0 a 9999.")
  .max(DIRECTORY_POSITION_MAX, "Use um número de 0 a 9999.");

/** Vínculo opcional (categoria, superior, departamento responsável, área); `null` = sem vínculo. */
export const directoryLinkIdSchema = id.nullable();

// ------------------------------------------------------------------ comuns

/** `?version=` das exclusões. */
export const directoryVersionQuerySchema = z.object({ version: z.coerce.number().int().min(1) });

/** Resposta de criar (`201`) e de alterar (`200`). */
export const directorySavedSchema = z.object({ id: z.number().int(), version: z.number().int() });
export type DirectorySaved = z.infer<typeof directorySavedSchema>;

/**
 * Filtros das listas. `categoryId=none` traz só os itens sem categoria; `active` é `true` ou
 * `false` (ausente = todos).
 */
export const directoryListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  categoryId: z.union([z.literal("none"), queryId]).optional(),
  active: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});
export type DirectoryListQuery = z.infer<typeof directoryListQuerySchema>;

/** Categoria, como aparece nos itens. */
export const directoryCategoryRefSchema = z.object({ id: z.number().int(), name: z.string() });
/** Departamento superior ou responsável, como aparece nos itens. */
export const departmentRefSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  acronym: z.string(),
});
export type DepartmentRef = z.infer<typeof departmentRefSchema>;

// ------------------------------------------------------------------ categorias

export const directoryCategoryListQuerySchema = z.object({ kind: directoryKindSchema.optional() });
export type DirectoryCategoryListQuery = z.infer<typeof directoryCategoryListQuerySchema>;

/** `POST /directory/categories`: a categoria nova entra no fim da ordem do tipo. */
export const directoryCategoryCreateSchema = z
  .object({ kind: directoryKindSchema, name: directoryCategoryNameSchema })
  .strict();
export type DirectoryCategoryCreate = z.infer<typeof directoryCategoryCreateSchema>;

/** `PATCH /directory/categories/:id`. */
export const directoryCategoryPatchSchema = z
  .object({ name: directoryCategoryNameSchema, version: versionSchema })
  .strict();
export type DirectoryCategoryPatch = z.infer<typeof directoryCategoryPatchSchema>;

export const directoryCategoryDtoSchema = z.object({
  id: z.number().int(),
  kind: directoryKindSchema,
  name: z.string(),
  position: z.number().int(),
  /** Itens (ativos e inativos) na categoria; acima de 0, a exclusão dá `409 category_in_use`. */
  itemCount: z.number().int(),
  version: z.number().int(),
});
export type DirectoryCategoryDto = z.infer<typeof directoryCategoryDtoSchema>;
export const directoryCategoryListSchema = z.object({ items: z.array(directoryCategoryDtoSchema) });

// ------------------------------------------------------------------ departamentos

const departmentOptionalFields = {
  parentId: directoryLinkIdSchema.optional(),
  categoryId: directoryLinkIdSchema.optional(),
  /** Área de permissão (só um vínculo, FR-027); conferida no serviço. */
  areaId: directoryLinkIdSchema.optional(),
  phone: departmentPhoneSchema.optional(),
  extension: departmentExtensionSchema.optional(),
  email: departmentEmailSchema.optional(),
  location: departmentLocationSchema.optional(),
  hours: departmentHoursSchema.optional(),
  manager: departmentManagerSchema.optional(),
  /** Ausente ao criar = 0. */
  position: directoryPositionSchema.optional(),
  /** Ausente ao criar = ativo. */
  active: z.boolean().optional(),
};

/** `POST /directory/departments`. */
export const departmentCreateSchema = z
  .object({ name: directoryNameSchema, acronym: departmentAcronymSchema, ...departmentOptionalFields })
  .strict();
export type DepartmentCreate = z.infer<typeof departmentCreateSchema>;

/** `PATCH /directory/departments/:id`: campos parciais + `version`. */
export const departmentPatchSchema = z
  .object({
    name: directoryNameSchema.optional(),
    acronym: departmentAcronymSchema.optional(),
    ...departmentOptionalFields,
    version: versionSchema,
  })
  .strict();
export type DepartmentPatch = z.infer<typeof departmentPatchSchema>;

/** Item da lista e de `GET /directory/departments/:id` (a mesma forma). */
export const departmentDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  acronym: z.string(),
  parentId: z.number().int().nullable(),
  parent: departmentRefSchema.nullable(),
  categoryId: z.number().int().nullable(),
  category: directoryCategoryRefSchema.nullable(),
  areaId: z.number().int().nullable(),
  phone: z.string().nullable(),
  extension: z.string().nullable(),
  email: z.string().nullable(),
  location: z.string().nullable(),
  hours: z.string().nullable(),
  manager: z.string().nullable(),
  position: z.number().int(),
  active: z.boolean(),
  /** Departamentos que ficam sem superior se este for excluído (aviso antes de excluir). */
  childCount: z.number().int(),
  /** Sistemas que ficam sem departamento responsável se este for excluído. */
  systemCount: z.number().int(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DepartmentDto = z.infer<typeof departmentDtoSchema>;
export const departmentPageSchema = pageSchema(departmentDtoSchema);
export type DepartmentPage = z.infer<typeof departmentPageSchema>;

// ------------------------------------------------------------------ sistemas

const systemOptionalFields = {
  categoryId: directoryLinkIdSchema.optional(),
  description: systemDescriptionSchema.optional(),
  departmentId: directoryLinkIdSchema.optional(),
  /** `true` = interno, `false` = externo; ausente ao criar = interno. */
  internal: z.boolean().optional(),
  position: directoryPositionSchema.optional(),
  active: z.boolean().optional(),
};

/** `POST /directory/systems`. */
export const systemCreateSchema = z
  .object({ name: directoryNameSchema, url: systemUrlSchema, ...systemOptionalFields })
  .strict();
export type SystemCreate = z.infer<typeof systemCreateSchema>;

/** `PATCH /directory/systems/:id`: campos parciais + `version`. */
export const systemPatchSchema = z
  .object({
    name: directoryNameSchema.optional(),
    url: systemUrlSchema.optional(),
    ...systemOptionalFields,
    version: versionSchema,
  })
  .strict();
export type SystemPatch = z.infer<typeof systemPatchSchema>;

/** Item da lista e de `GET /directory/systems/:id` (a mesma forma). */
export const systemDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  url: z.string(),
  categoryId: z.number().int().nullable(),
  category: directoryCategoryRefSchema.nullable(),
  description: z.string().nullable(),
  departmentId: z.number().int().nullable(),
  department: departmentRefSchema.nullable(),
  internal: z.boolean(),
  position: z.number().int(),
  active: z.boolean(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SystemDto = z.infer<typeof systemDtoSchema>;
export const systemPageSchema = pageSchema(systemDtoSchema);
export type SystemPage = z.infer<typeof systemPageSchema>;

// ------------------------------------------------------------------ ordem

export const DIRECTORY_COLLECTIONS = ["categories", "departments", "systems"] as const;
export const directoryCollectionSchema = z.enum(DIRECTORY_COLLECTIONS);
export type DirectoryCollection = z.infer<typeof directoryCollectionSchema>;

const orderIds = z
  .array(id)
  .max(DIRECTORY_POSITION_MAX + 1, `Envie no máximo ${DIRECTORY_POSITION_MAX + 1} itens.`);

/** `PUT /directory/categories/order`: todas as categorias do tipo, na ordem nova. */
export const directoryCategoryOrderSchema = z
  .object({ scope: z.object({ kind: directoryKindSchema }).strict(), ids: orderIds })
  .strict();
export type DirectoryCategoryOrder = z.infer<typeof directoryCategoryOrderSchema>;

/**
 * `PUT /directory/departments/order` e `…/systems/order`: todos os itens do escopo (ativos e
 * inativos), na ordem nova. `categoryId` = a categoria; `null` = os sem categoria; ausente = a
 * coleção inteira.
 */
export const directoryItemOrderSchema = z
  .object({ scope: z.object({ categoryId: directoryLinkIdSchema.optional() }).strict(), ids: orderIds })
  .strict();
export type DirectoryItemOrder = z.infer<typeof directoryItemOrderSchema>;

// ------------------------------------------------------------------ visibilidade

/** Campos configuráveis por tipo (data-model.md `directory_field_visibility.field`); lista fechada. */
export const DIRECTORY_VISIBILITY_FIELDS = {
  department: [
    "acronym",
    "parent",
    "category",
    "phone",
    "extension",
    "email",
    "location",
    "hours",
    "manager",
  ],
  system: ["url", "category", "description", "department", "internal"],
} as const satisfies Record<DirectoryKind, readonly string[]>;

/** data-model.md `directory_field_visibility.visibility`: todos, só com login ou ninguém. */
export const directoryVisibilitySchema = z.enum(["public", "login", "hidden"]);
export type DirectoryVisibility = z.infer<typeof directoryVisibilitySchema>;

const visibilityValue = { visibility: directoryVisibilitySchema, version: versionSchema };

/** Corpo de `PUT /directory/visibility`: cada par `entity`/`field` tem de estar na lista fechada. */
export const directoryVisibilityUpdateSchema = z
  .object({
    items: z.array(
      z.discriminatedUnion("entity", [
        z
          .object({
            entity: z.literal("department"),
            field: z.enum(DIRECTORY_VISIBILITY_FIELDS.department),
            ...visibilityValue,
          })
          .strict(),
        z
          .object({
            entity: z.literal("system"),
            field: z.enum(DIRECTORY_VISIBILITY_FIELDS.system),
            ...visibilityValue,
          })
          .strict(),
      ]),
    ),
  })
  .strict();
export type DirectoryVisibilityUpdate = z.infer<typeof directoryVisibilityUpdateSchema>;

// ------------------------------------------------------------------ áreas

/** `GET /directory/area-options`: áreas ativas. */
export const directoryAreaOptionsSchema = z.object({
  items: z.array(z.object({ id: z.number().int(), name: z.string() })),
});
export type DirectoryAreaOptions = z.infer<typeof directoryAreaOptionsSchema>;
