import { z } from "zod";

/** Ações possíveis sobre um recurso (data-model `access_role_permissions.action`). */
export const ACTIONS = ["view", "create", "edit", "delete", "publish"] as const;

/** Nome de cada ação na interface e nas mensagens (pt-BR). */
export const ACTION_LABELS: Record<Action, string> = {
  view: "Ver",
  create: "Criar",
  edit: "Editar",
  delete: "Excluir",
  publish: "Publicar",
};
export const actionSchema = z.enum(ACTIONS);
export type Action = z.infer<typeof actionSchema>;

/** Alcance de uma permissão (data-model `access_role_permissions.scope`). */
export const SCOPES = ["none", "own", "all"] as const;
export const scopeSchema = z.enum(SCOPES);
export type Scope = z.infer<typeof scopeSchema>;

/** Perfis de exemplo que recebem `defaultGrants` (data-model `access_roles.seed_key`). */
export type SeedKey = "editor" | "author";

export interface ResourceDefinition {
  /** "<módulo>.<recurso>" */
  id: string;
  /** Rótulo em pt-BR exibido na matriz */
  label: string;
  actions: Action[];
  /** permite alcance "Próprios" */
  ownable: boolean;
  /** permite restrição por área */
  areaScoped: boolean;
  /** fora da matriz; só Administrador */
  adminOnly?: boolean;
  /** aplicado só no primeiro registro do recurso (data-model `access_known_resources`) */
  defaultGrants?: Partial<Record<SeedKey, Array<{ action: Action; scope: Scope }>>>;
}

export const resourceIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*\.[a-z][a-z0-9-]*$/, "Identificador de recurso inválido");

/** Permissão de um perfil: recurso × ação × alcance × áreas. */
export const permissionSchema = z
  .object({
    resource: resourceIdSchema,
    action: actionSchema,
    scope: scopeSchema,
    /** true = todas as áreas (explícito); false = só `areaIds` (vazio = nenhuma área) */
    allAreas: z.boolean().default(true),
    areaIds: z.array(z.number().int().positive()).max(500).default([]),
  })
  .refine((p) => p.action !== "create" || p.scope !== "own", {
    message: "Criar aceita apenas Nenhum ou Todos",
    path: ["scope"],
  });
export type Permission = z.infer<typeof permissionSchema>;

/** Concessão efetiva usada pelo motor de autorização. */
export interface Grant {
  resource: string;
  action: Action;
  scope: Scope;
  allAreas: boolean;
  areaIds: number[];
}
