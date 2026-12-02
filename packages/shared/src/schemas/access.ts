import { z } from "zod";
import { actionSchema, permissionSchema, scopeSchema } from "../permissions.ts";
import { usernameSchema } from "./auth.ts";
import { pageSchema, paginationQuerySchema, versionSchema } from "./common.ts";

// Usuários, perfis, matriz e áreas (T074, data-model.md módulo `access`, contracts/api.md).

const id = z.number().int().positive();

// ------------------------------------------------------------------ usuários

/** data-model.md `access_users.display_name`: 1–120. */
export const displayNameSchema = z
  .string()
  .trim()
  .min(1, "Informe o nome.")
  .max(120, "Use no máximo 120 caracteres.");

/** data-model.md `access_users.email`: opcional; vazio vira `null`. */
export const emailSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.email("E-mail inválido.").trim().max(254).nullable(),
);

export const USER_STATUSES = ["active", "disabled"] as const;
export const userStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.infer<typeof userStatusSchema>;

export const userCreateSchema = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
  email: emailSchema.optional(),
  roleId: id,
  password: z.string().min(1, "Informe a senha inicial.").max(256),
});
export type UserCreate = z.infer<typeof userCreateSchema>;

export const userPatchSchema = z
  .object({
    displayName: displayNameSchema.optional(),
    email: emailSchema.optional(),
    roleId: id.optional(),
    status: userStatusSchema.optional(),
    version: versionSchema,
  })
  .strict();
export type UserPatch = z.infer<typeof userPatchSchema>;

export const userListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  status: userStatusSchema.optional(),
  roleId: z.coerce.number().int().positive().optional(),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;

export const roleRefSchema = z.object({ id: z.number().int(), name: z.string(), isSystem: z.boolean() });
export type RoleRef = z.infer<typeof roleRefSchema>;

export const userDtoSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  role: roleRefSchema,
  status: userStatusSchema,
  mustChangePassword: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
  version: z.number().int(),
});
export type UserDto = z.infer<typeof userDtoSchema>;

export const userPageSchema = pageSchema(userDtoSchema);
export type UserPage = z.infer<typeof userPageSchema>;

/** Perfis que podem ser atribuídos no formulário de usuário (sem exigir "ver perfis"). */
export const roleOptionsSchema = z.object({ items: z.array(roleRefSchema) });

export const resetPasswordResponseSchema = z.object({ temporaryPassword: z.string() });

// ------------------------------------------------------------------ perfis e matriz

/** data-model.md `access_roles.name`: 1–60, único sem diferenciar maiúsculas. */
export const roleNameSchema = z
  .string()
  .trim()
  .min(1, "Informe o nome.")
  .max(60, "Use no máximo 60 caracteres.");
/** data-model.md `access_roles.description`: até 300. */
export const roleDescriptionSchema = z.string().trim().max(300, "Use no máximo 300 caracteres.");

export const roleCreateSchema = z.object({
  name: roleNameSchema,
  description: roleDescriptionSchema.default(""),
});
export type RoleCreate = z.infer<typeof roleCreateSchema>;

/** `PUT /roles/:id`: substitui nome, descrição e a matriz inteira de uma vez. */
export const rolePutSchema = z.object({
  name: roleNameSchema,
  description: roleDescriptionSchema.default(""),
  permissions: z.array(permissionSchema).max(2000),
  version: versionSchema,
});
export type RolePut = z.infer<typeof rolePutSchema>;

export const roleSummarySchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string(),
  isSystem: z.boolean(),
  userCount: z.number().int(),
  version: z.number().int(),
});
export type RoleSummary = z.infer<typeof roleSummarySchema>;

export const rolePermissionSchema = z.object({
  resource: z.string(),
  action: actionSchema,
  scope: scopeSchema,
  allAreas: z.boolean(),
  areaIds: z.array(z.number().int()),
});

export const roleDetailSchema = roleSummarySchema.extend({ permissions: z.array(rolePermissionSchema) });
export type RoleDetail = z.infer<typeof roleDetailSchema>;

export const roleListSchema = z.object({ items: z.array(roleSummarySchema) });

/** Catálogo da matriz (`GET /resources`). */
export const resourceDtoSchema = z.object({
  id: z.string(),
  label: z.string(),
  actions: z.array(actionSchema),
  ownable: z.boolean(),
  areaScoped: z.boolean(),
});
export type ResourceDto = z.infer<typeof resourceDtoSchema>;

// ------------------------------------------------------------------ áreas

/** data-model.md `access_areas.name`: 1–80, único sem diferenciar maiúsculas. */
export const areaNameSchema = z
  .string()
  .trim()
  .min(1, "Informe o nome.")
  .max(80, "Use no máximo 80 caracteres.");

export const areaCreateSchema = z.object({ name: areaNameSchema });
export const areaPatchSchema = z
  .object({ name: areaNameSchema.optional(), active: z.boolean().optional(), version: versionSchema })
  .strict();
export type AreaPatch = z.infer<typeof areaPatchSchema>;

export const areaDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  active: z.boolean(),
  version: z.number().int(),
});
export type AreaDto = z.infer<typeof areaDtoSchema>;
export const areaListSchema = z.object({ items: z.array(areaDtoSchema) });

/** `GET /resources`: tudo o que o editor da matriz precisa (recursos e áreas, inclusive desativadas). */
export const resourceListSchema = z.object({
  items: z.array(resourceDtoSchema),
  areas: z.array(areaDtoSchema),
});
