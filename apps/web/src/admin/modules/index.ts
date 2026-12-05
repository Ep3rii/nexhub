import type { Action } from "@nexhub/shared";
import { type ComponentType, lazy } from "react";
import type { Params } from "../../router/index.ts";
import { SITE_SCREENS } from "./site/index.ts";

/**
 * Módulos de administração (T082): cada tela declara rota, título, item de menu e a permissão
 * que a libera (FR-026). O código de cada módulo é carregado sob demanda (chunk próprio).
 */

/** Quem vê a tela: só administrador, quem tem a ação no recurso, ou qualquer sessão. */
export type Requirement = { adminOnly: true } | { resource: string; action: Action } | null;

export interface AdminScreen {
  path: string;
  title: string;
  /** Item do menu (omitido = tela fora do menu, ex.: formulários). */
  menu?: string;
  /** Grupo do menu (ex.: "Site"): itens seguidos do mesmo grupo ficam sob um título. */
  group?: string;
  /** Contador ao lado do item do menu (ex.: "Aguardando publicação"); carregado sob demanda. */
  MenuBadge?: ComponentType;
  requires: Requirement;
  Component: ComponentType<{ params: Params }>;
}

const UsersPage = lazy(() => import("./users/UsersPage.tsx"));
const UserFormPage = lazy(() => import("./users/UserFormPage.tsx"));
const RolesPage = lazy(() => import("./roles/RolesPage.tsx"));
const RoleEditorPage = lazy(() => import("./roles/RoleEditorPage.tsx"));
const AreasPage = lazy(() => import("./areas/AreasPage.tsx"));
const BackupsPage = lazy(() => import("./backup/BackupsPage.tsx"));
const AuditPage = lazy(() => import("./audit/AuditPage.tsx"));
// TEMPORÁRIA (T065): sonda de CSP do editor; sai em T095 com a pasta editor/spike/
const CspProbe = lazy(() => import("./site/editor/spike/CspProbe.tsx"));

export const MODULE_SCREENS: AdminScreen[] = [
  ...SITE_SCREENS,
  {
    path: "/admin/usuarios",
    title: "Usuários",
    menu: "Usuários",
    requires: { resource: "access.users", action: "view" },
    Component: UsersPage,
  },
  {
    path: "/admin/usuarios/novo",
    title: "Novo usuário",
    requires: { resource: "access.users", action: "create" },
    Component: UserFormPage,
  },
  {
    path: "/admin/usuarios/:id",
    title: "Usuário",
    requires: { resource: "access.users", action: "view" },
    Component: UserFormPage,
  },
  {
    path: "/admin/perfis",
    title: "Perfis e permissões",
    menu: "Perfis e permissões",
    requires: { resource: "access.roles", action: "view" },
    Component: RolesPage,
  },
  {
    path: "/admin/perfis/:id",
    title: "Perfil",
    requires: { resource: "access.roles", action: "view" },
    Component: RoleEditorPage,
  },
  {
    path: "/admin/areas",
    title: "Áreas",
    menu: "Áreas",
    requires: { resource: "access.areas", action: "view" },
    Component: AreasPage,
  },
  {
    path: "/admin/backups",
    title: "Backups",
    menu: "Backups",
    requires: { adminOnly: true },
    Component: BackupsPage,
  },
  {
    path: "/admin/auditoria",
    title: "Auditoria",
    menu: "Auditoria",
    requires: { resource: "audit.events", action: "view" },
    Component: AuditPage,
  },
  {
    path: "/admin/site/sonda-csp",
    title: "Sonda de CSP do editor",
    requires: { resource: "site.pages", action: "edit" },
    Component: CspProbe,
  },
];
