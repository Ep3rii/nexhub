import { lazy } from "react";
import type { AdminScreen } from "../index.ts";

/**
 * Registro do módulo Site no painel (T077): grupo "Site" no menu com Páginas, Aguardando
 * publicação (com contador) e Imagens. Cada tela e o próprio contador são carregados sob demanda,
 * num chunk à parte; o construtor (T090) entra depois, também por `lazy()`.
 *
 * Permissões (data-model, "Permissões"; contracts/api.md): a lista de páginas e a biblioteca de
 * imagens pedem `site.pages: view`; "Aguardando publicação" pede `site.pages: publish`, porque a
 * fila e o contador só mostram o que a pessoa pode publicar (FR-020a).
 */

const SITE_GROUP = "Site";

const PagesPage = lazy(() => import("./pages/PagesPage.tsx"));
const ReviewQueuePage = lazy(() => import("./pages/ReviewQueuePage.tsx"));
const ImagesPage = lazy(() => import("./images/ImagesPage.tsx"));
const ReviewCountBadge = lazy(() => import("./ReviewCountBadge.tsx"));
const PagePreviewScreen = lazy(() => import("./preview/PagePreviewScreen.tsx"));

export const SITE_SCREENS: AdminScreen[] = [
  {
    path: "/admin/site/paginas",
    title: "Páginas",
    menu: "Páginas",
    group: SITE_GROUP,
    requires: { resource: "site.pages", action: "view" },
    Component: PagesPage,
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
    // fora do menu: aberta pelo editor e pelas ações da página (T091, FR-018)
    path: "/admin/site/paginas/:id/previa",
    title: "Pré-visualizar página",
    requires: { resource: "site.pages", action: "view" },
    Component: PagePreviewScreen,
  },
];
