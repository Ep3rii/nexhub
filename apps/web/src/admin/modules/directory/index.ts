import { lazy } from "react";
import type { AdminScreen } from "../index.ts";

/**
 * Registro do diretório no painel (T134, T135; FR-027, FR-030): grupo "Diretório" no menu com
 * Departamentos, Sistemas, Categorias, Planilhas (CSV) (FR-027a) e, só para o Administrador,
 * Visibilidade dos campos; os formulários ficam fora do menu. Cada tela é carregada sob demanda.
 */

const GROUP = "Diretório";
const VIEW = { resource: "directory.entries", action: "view" } as const;
const CREATE = { resource: "directory.entries", action: "create" } as const;

const DepartmentsPage = lazy(() => import("./DepartmentsPage.tsx"));
const DepartmentFormPage = lazy(() => import("./DepartmentFormPage.tsx"));
const SystemsPage = lazy(() => import("./SystemsPage.tsx"));
const SystemFormPage = lazy(() => import("./SystemFormPage.tsx"));
const CategoriesPage = lazy(() => import("./CategoriesPage.tsx"));
const CsvScreen = lazy(() => import("./CsvScreen.tsx"));
const VisibilityScreen = lazy(() => import("./VisibilityScreen.tsx"));

// "novo" antes de ":id" (a primeira rota que casa vence)
export const DIRECTORY_SCREENS: AdminScreen[] = [
  {
    path: "/admin/diretorio/departamentos",
    title: "Departamentos",
    menu: "Departamentos",
    group: GROUP,
    requires: VIEW,
    Component: DepartmentsPage,
  },
  {
    path: "/admin/diretorio/departamentos/novo",
    title: "Novo departamento",
    requires: CREATE,
    Component: DepartmentFormPage,
  },
  {
    path: "/admin/diretorio/departamentos/:id",
    title: "Departamento",
    requires: VIEW,
    Component: DepartmentFormPage,
  },
  {
    path: "/admin/diretorio/sistemas",
    title: "Sistemas",
    menu: "Sistemas",
    group: GROUP,
    requires: VIEW,
    Component: SystemsPage,
  },
  {
    path: "/admin/diretorio/sistemas/novo",
    title: "Novo sistema",
    requires: CREATE,
    Component: SystemFormPage,
  },
  {
    path: "/admin/diretorio/sistemas/:id",
    title: "Sistema",
    requires: VIEW,
    Component: SystemFormPage,
  },
  {
    path: "/admin/diretorio/categorias",
    title: "Categorias do diretório",
    menu: "Categorias",
    group: GROUP,
    requires: VIEW,
    Component: CategoriesPage,
  },
  {
    path: "/admin/diretorio/planilhas",
    title: "Planilhas (CSV)",
    menu: "Planilhas (CSV)",
    group: GROUP,
    requires: VIEW,
    Component: CsvScreen,
  },
  {
    path: "/admin/diretorio/visibilidade",
    title: "Visibilidade dos campos",
    menu: "Visibilidade dos campos",
    group: GROUP,
    requires: { adminOnly: true },
    Component: VisibilityScreen,
  },
];
