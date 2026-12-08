import { lazy } from "react";
import type { AdminScreen } from "../index.ts";

/**
 * Registro do módulo Site no painel (T077): grupo "Site" no menu com Páginas, Aguardando
 * publicação (com contador) e Imagens; fora do menu, "Nova página", o resumo da página com as
 * ações e o histórico (T078, T093, T094). Cada tela e o próprio contador são carregados sob demanda,
 * num chunk à parte; o construtor (T090) também, por `lazy()`: o dnd-kit e o ProseMirror só são
 * baixados quando alguém abre o editor.
 *
 * Permissões (data-model, "Permissões"; contracts/api.md): a lista de páginas e a biblioteca de
 * imagens pedem `site.pages: view`; "Aguardando publicação" pede `site.pages: publish`, porque a
 * fila e o contador só mostram o que a pessoa pode publicar (FR-020a). O editor de menu (T116) pede
 * `site.navigation: view`; o layout (cabeçalho e rodapé, T117), `site.layout: view`.
 */

const SITE_GROUP = "Site";

const PagesPage = lazy(() => import("./pages/PagesPage.tsx"));
const NewPagePage = lazy(() => import("./pages/NewPagePage.tsx"));
const PageScreen = lazy(() => import("./pages/PageScreen.tsx"));
const PageHistoryScreen = lazy(() => import("./pages/HistoryScreen.tsx"));
const ReviewQueuePage = lazy(() => import("./pages/ReviewQueuePage.tsx"));
const ImagesPage = lazy(() => import("./images/ImagesPage.tsx"));
const ReviewCountBadge = lazy(() => import("./ReviewCountBadge.tsx"));
const PagePreviewScreen = lazy(() => import("./preview/PagePreviewScreen.tsx"));
const NavScreen = lazy(() => import("./nav/NavScreen.tsx"));
const NavPreviewScreen = lazy(() => import("./nav/NavPreviewScreen.tsx"));
const PageEditorScreen = lazy(() => import("./editor/index.tsx"));
const LayoutPage = lazy(() => import("./layout/LayoutPage.tsx"));
const HeaderEditorScreen = lazy(async () => ({
  default: (await import("./layout/LayoutEditorScreens.tsx")).HeaderEditorScreen,
}));
const FooterEditorScreen = lazy(async () => ({
  default: (await import("./layout/LayoutEditorScreens.tsx")).FooterEditorScreen,
}));
const HeaderPreviewScreen = lazy(async () => ({
  default: (await import("./layout/LayoutPreviewScreens.tsx")).HeaderPreviewScreen,
}));
const FooterPreviewScreen = lazy(async () => ({
  default: (await import("./layout/LayoutPreviewScreens.tsx")).FooterPreviewScreen,
}));

const LAYOUT_VIEW = { resource: "site.layout", action: "view" } as const;

export const SITE_SCREENS: AdminScreen[] = [
  {
    path: "/admin/site/paginas",
    title: "Páginas",
    menu: "Páginas",
    group: SITE_GROUP,
    requires: { resource: "site.pages", action: "view" },
    Component: PagesPage,
  },
  // fora do menu (T078, T093, T094); "nova" antes de ":id" (a primeira rota que casa vence)
  {
    path: "/admin/site/paginas/nova",
    title: "Nova página",
    requires: { resource: "site.pages", action: "create" },
    Component: NewPagePage,
  },
  {
    path: "/admin/site/paginas/:id",
    title: "Página",
    requires: { resource: "site.pages", action: "view" },
    Component: PageScreen,
  },
  {
    path: "/admin/site/paginas/:id/historico",
    title: "Histórico da página",
    requires: { resource: "site.pages", action: "view" },
    Component: PageHistoryScreen,
  },
  {
    // o construtor (T090); o alcance (próprias ou todas, áreas) é conferido pelo servidor
    path: "/admin/site/paginas/:id/editar",
    title: "Editar página",
    requires: { resource: "site.pages", action: "edit" },
    Component: PageEditorScreen,
  },
  {
    path: "/admin/site/aguardando",
    title: "Aguardando publicação",
    menu: "Aguardando publicação",
    group: SITE_GROUP,
    requires: { resource: "site.pages", action: "publish" },
    Component: ReviewQueuePage,
    MenuBadge: ReviewCountBadge,
  },
  {
    path: "/admin/site/imagens",
    title: "Imagens",
    menu: "Imagens",
    group: SITE_GROUP,
    requires: { resource: "site.pages", action: "view" },
    Component: ImagesPage,
  },
  {
    path: "/admin/site/menu",
    title: "Menu do site",
    menu: "Menu",
    group: SITE_GROUP,
    requires: { resource: "site.navigation", action: "view" },
    Component: NavScreen,
  },
  {
    // fora do menu: aberta pelo editor de menu
    path: "/admin/site/menu/previa",
    title: "Pré-visualizar menu",
    requires: { resource: "site.navigation", action: "view" },
    Component: NavPreviewScreen,
  },
  {
    path: "/admin/site/layout",
    title: "Layout do site",
    menu: "Layout",
    group: SITE_GROUP,
    requires: LAYOUT_VIEW,
    Component: LayoutPage,
  },
  // fora do menu: abertas pela tela "Layout" e pelo editor
  {
    path: "/admin/site/layout/cabecalho/editar",
    title: "Editar cabeçalho",
    requires: LAYOUT_VIEW,
    Component: HeaderEditorScreen,
  },
  {
    path: "/admin/site/layout/rodape/editar",
    title: "Editar rodapé",
    requires: LAYOUT_VIEW,
    Component: FooterEditorScreen,
  },
  {
    path: "/admin/site/layout/cabecalho/previa",
    title: "Pré-visualizar cabeçalho",
    requires: LAYOUT_VIEW,
    Component: HeaderPreviewScreen,
  },
  {
    path: "/admin/site/layout/rodape/previa",
    title: "Pré-visualizar rodapé",
    requires: LAYOUT_VIEW,
    Component: FooterPreviewScreen,
  },
  {
    // fora do menu: aberta pelo editor e pelas ações da página (T091, FR-018)
    path: "/admin/site/paginas/:id/previa",
    title: "Pré-visualizar página",
    requires: { resource: "site.pages", action: "view" },
    Component: PagePreviewScreen,
  },
];
