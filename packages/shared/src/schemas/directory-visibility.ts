import { z } from "zod";
import { versionSchema } from "./common.ts";
import type { DirectoryKind } from "./directory.ts";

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

const visibilitySettingSchema = z.object({
  field: z.string(),
  label: z.string(),
  visibility: directoryVisibilitySchema,
  version: z.number().int(),
});

/** Resposta de `GET` e `PUT /directory/visibility`. */
export const directoryVisibilitySettingsSchema = z.object({
  department: z.array(visibilitySettingSchema),
  system: z.array(visibilitySettingSchema),
});
export type DirectoryVisibilitySettings = z.infer<typeof directoryVisibilitySettingsSchema>;
