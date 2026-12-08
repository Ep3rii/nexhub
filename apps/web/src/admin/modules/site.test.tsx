import type { MeResponse } from "@nexhub/shared";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { err, fakeFetch, json, me, menuLabels, render, text, until } from "../test-utils.tsx";
import { notifyReviewCountChanged } from "./site/review-count.ts";

/** Registro do módulo Site no painel (T077): grupo do menu, permissões, rotas e contador. */

function grant(resource: string, actions: string[]): MeResponse["permissions"] {
  return actions.map((action) => ({ resource, action, scope: "all", allAreas: true, areaIds: [] }));
}

function person(role: string, permissions: MeResponse["permissions"]) {
  return me({
    isAdmin: false,
    user: { ...me().user, displayName: role, role: { id: 9, name: role, isSystem: false } },
    permissions,
  });
}

const badge = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-testid="review-count"]');
const siteGroup = (el: HTMLElement) =>
  el.querySelector<HTMLElement>('nav[aria-label="Menu do painel"] ul[aria-labelledby^="menu-grupo-"]');

describe("módulo Site no painel", () => {
  it("Autor (sem publicar) vê Páginas e Imagens no grupo Site, sem Aguardando publicação", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, person("Autor", grant("site.pages", ["view", "create", "edit"]))),
    });
    const el = await render("/admin");

    expect(menuLabels(el)).toEqual(["Início", "Páginas", "Imagens"]);
    const group = siteGroup(el);
    const heading = el.querySelector(`#${group?.getAttribute("aria-labelledby")}`);
    expect(heading?.textContent).toBe("Site");
    expect(group?.querySelectorAll("a")).toHaveLength(2);
    // sem o item, o contador nem é pedido
    expect(calls).not.toContain("GET /site/pages/review-count");
  });

  it("Editor vê o contador com o número no nome acessível; zero esconde", async () => {
    fakeFetch({
      "GET /auth/me": () =>
        json(200, person("Editor", grant("site.pages", ["view", "create", "edit", "publish", "delete"]))),
      "GET /site/pages/review-count": [() => json(200, { pending: 3 }), () => json(200, { pending: 0 })],
    });
    const el = await render("/admin");
    await until(() => badge(el) !== null);

    expect(menuLabels(el)).toEqual(["Início", "Páginas", "Aguardando publicação, 3 páginas", "Imagens"]);
    expect(badge(el)?.textContent).toBe(", 3 páginas");
    const link = badge(el)?.closest("a");
    expect(link?.getAttribute("href")).toBe("#/admin/site/aguardando");

    // uma tela avisa que a fila mudou (ex.: depois de publicar): o contador busca de novo
    act(() => notifyReviewCountChanged());
    await until(() => badge(el) === null);
    expect(badge(el)).toBeNull();
  });

  it("uma página só: singular; falha do contador não derruba o menu", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, person("Editor", grant("site.pages", ["view", "publish"]))),
      "GET /site/pages/review-count": [() => json(200, { pending: 1 }), () => json(500, err("internal"))],
    });
    const el = await render("/admin");
    await until(() => badge(el) !== null);
    expect(badge(el)?.textContent).toBe(", 1 página");

    act(() => notifyReviewCountChanged());
    await until(() => badge(el) === null);
    expect(menuLabels(el)).toEqual(["Início", "Páginas", "Aguardando publicação", "Imagens"]);
  });

  it("as telas abrem sob demanda pelo endereço, com título e item atual", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, person("Editor", grant("site.pages", ["view", "publish"]))),
      "GET /site/pages/review-count": () => json(200, { pending: 0 }),
    });
    const el = await render("/admin/site/imagens");
    await until(() => el.querySelector("main h1")?.textContent === "Imagens");

    expect(el.querySelector("main h1")?.textContent).toBe("Imagens");
    expect(document.title).toBe("Imagens · Painel");
    expect(el.querySelector('[aria-current="page"]')?.textContent).toBe("Imagens");
  });

  it("sem publicar, Aguardando publicação pelo endereço é recusada", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, person("Autor", grant("site.pages", ["view"]))),
    });
    const el = await render("/admin/site/aguardando");
    expect(text(el)).toContain("Você não tem permissão para acessar esta tela.");
  });

  it("sem nenhuma permissão do site, o grupo some", async () => {
    fakeFetch({ "GET /auth/me": () => json(200, person("Leitor", [])) });
    const el = await render("/admin/site/paginas");
    expect(menuLabels(el)).toEqual(["Início"]);
    expect(siteGroup(el)).toBeNull();
    expect(text(el)).toContain("Você não tem permissão para acessar esta tela.");
  });
});
