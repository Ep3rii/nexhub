import type { MeResponse } from "@nexhub/shared";
import { formatDateTime } from "@nexhub/shared/i18n/format";
import { THEME_SEED } from "@nexhub/shared/site/theme";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ToastProvider } from "../../../ui/Toast.tsx";
import { SessionProvider } from "../../session.tsx";
import { buttonByText, err, fakeFetch, json, me, render, text, type, until } from "../../test-utils.tsx";
import type { PageDetail } from "./api.ts";
import { PageActions } from "./pages/PageActions.tsx";

/** Telas de páginas (T078), ações da página (T093) e histórico mínimo (T094). */

function grant(actions: string[], allAreas = true): MeResponse["permissions"] {
  return actions.map((action) => ({
    resource: "site.pages",
    action,
    scope: "all" as const,
    allAreas,
    areaIds: allAreas ? [] : [4],
  }));
}

function person(role: string, permissions: MeResponse["permissions"]) {
  return me({
    isAdmin: false,
    user: { ...me().user, displayName: role, role: { id: 9, name: role, isSystem: false } },
    permissions,
  });
}

const AUTOR = person("Autor", grant(["view", "create", "edit"]));
const EDITOR = person("Editor", grant(["view", "create", "edit", "publish", "delete"]));

const bia = { id: 7, displayName: "Bia Autora" };
const edu = { id: 8, displayName: "Edu Editor" };
const doc = { format: 1, scope: "page", types: {}, nodes: [] };

const item = (over: Record<string, unknown> = {}) => ({
  id: 5,
  slug: "servicos",
  title: "Serviços",
  status: "changed",
  review: "pending",
  isHome: false,
  loginOnly: false,
  areaId: null,
  owner: bia,
  updatedAt: "2026-12-04T12:00:00.000Z",
  publishedAt: "2026-12-03T12:00:00.000Z",
  liveVersion: 2,
  ...over,
});

function detail(over: Partial<PageDetail> = {}): PageDetail {
  return {
    id: 5,
    slug: "servicos",
    slugLocked: true,
    isHome: false,
    areaId: null,
    owner: bia,
    draft: {
      title: "Serviços",
      loginOnly: false,
      doc: doc as never,
      rev: 4,
      savedAt: "2026-12-04T12:00:00.000Z",
    },
    live: {
      number: 2,
      rev: 3,
      title: "Serviços",
      loginOnly: false,
      publishedAt: "2026-12-03T12:00:00.000Z",
      publishedBy: edu,
    },
    review: { state: "none" },
    warnings: [],
    theme: { versionId: 3, doc: THEME_SEED },
    version: 9,
    ...over,
  };
}

const list = (items: unknown[]) => () => json(200, { items, page: 1, pageSize: 25, total: items.length });
const bodyOf = (init: RequestInit | undefined) => JSON.parse(String(init?.body));

function typeArea(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const click = (b: HTMLElement | undefined) => {
  if (!b) throw new Error("botão não encontrado");
  act(() => b.click());
};

const urls = (fetch: ReturnType<typeof fakeFetch>["fetch"]) =>
  fetch.mock.calls.map(([u]) => new URL(String(u), "http://localhost"));

describe("lista de páginas (T078)", () => {
  it("mostra situação e revisão em colunas separadas, com busca e Nova página", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, AUTOR),
      "GET /site/pages": list([
        item(),
        item({ id: 6, slug: "inicio", title: "Início", status: "published", review: "none", isHome: true }),
        item({ id: 7, slug: "rh", title: "RH", status: "draft", review: "returned", loginOnly: true }),
      ]),
    });
    const el = await render("/admin/site/paginas");
    await until(() => text(el).includes("Serviços"));

    const rows = [...el.querySelectorAll("tbody tr")].map((r) => r.textContent);
    expect(rows[0]).toContain("Com alterações não publicadas");
    expect(rows[0]).toContain("Em revisão");
    expect(rows[1]).toContain("Página inicial");
    expect(rows[1]).toContain("Publicada");
    expect(rows[1]).toContain("Sem revisão");
    expect(rows[2]).toContain("Rascunho");
    expect(rows[2]).toContain("Devolvida");
    expect(rows[2]).toContain("Somente com login");
    expect(el.querySelector('a[href="#/admin/site/paginas/5"]')?.textContent).toBe("Serviços");
    expect(buttonByText("Nova página", el)).toBeDefined();
    expect(el.querySelector("#filtro-situacao-pagina")).not.toBeNull();
    expect(el.querySelector("#filtro-revisao-pagina")).not.toBeNull();

    type(el.querySelector("#busca-paginas") as HTMLInputElement, " serv ");
    act(() => (el.querySelector("search form") as HTMLFormElement).requestSubmit());
    await until(() => urls(fetch).some((u) => u.searchParams.get("q") === "serv"));
    expect(
      urls(fetch).some((u) => u.pathname.endsWith("/site/pages") && u.searchParams.get("q") === "serv"),
    ).toBe(true);
  });

  it("Aguardando publicação lista só as páginas em revisão", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /site/pages/review-count": () => json(200, { pending: 1 }),
      "GET /site/pages": list([item()]),
    });
    const el = await render("/admin/site/aguardando");
    await until(() => text(el).includes("Serviços"));
    const call = urls(fetch).find((u) => u.pathname.endsWith("/site/pages"));
    expect(call?.searchParams.get("review")).toBe("pending");
    expect(el.querySelector("main h1")?.textContent).toBe("Aguardando publicação");
  });
});

describe("nova página (T078)", () => {
  it("sugere o endereço pelo título, confere e cria", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /site/pages/review-count": () => json(200, { pending: 0 }),
      "GET /site/area-options": () => json(200, { items: [{ id: 4, name: "RH" }] }),
      "GET /site/slug-available": () => json(200, { available: true }),
      "POST /site/pages": () => json(201, { id: 12, version: 1 }),
      "GET /site/pages/12": () => json(200, detail({ id: 12 })),
    });
    const el = await render("/admin/site/paginas/nova");
    await until(() => el.querySelector("#nova-pagina-titulo") !== null);

    type(el.querySelector("#nova-pagina-titulo") as HTMLInputElement, "Serviços Gerais");
    expect((el.querySelector("#nova-pagina-endereco") as HTMLInputElement).value).toBe("servicos-gerais");
    await until(() => text(el).includes("Endereço disponível."));
    const check = urls(fetch).find((u) => u.pathname.endsWith("/site/slug-available"));
    expect(check?.searchParams.get("slug")).toBe("servicos-gerais");

    act(() => (el.querySelector("main form") as HTMLFormElement).requestSubmit());
    await until(() => window.location.hash === "#/admin/site/paginas/12");
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(bodyOf(post?.[1])).toEqual({ title: "Serviços Gerais", slug: "servicos-gerais" });
  });

  it("endereço reservado é recusado sem ir ao servidor; endereço tomado vira erro no campo", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /site/pages/review-count": () => json(200, { pending: 0 }),
      "GET /site/area-options": () => json(200, { items: [] }),
      "GET /site/slug-available": () => json(200, { available: true }),
      "POST /site/pages": () => json(409, err("conflict", { reason: "slug_taken" })),
    });
    const el = await render("/admin/site/paginas/nova");
    await until(() => el.querySelector("#nova-pagina-titulo") !== null);

    type(el.querySelector("#nova-pagina-titulo") as HTMLInputElement, "Início");
    expect((el.querySelector("#nova-pagina-endereco") as HTMLInputElement).value).toBe("inicio");
    expect(text(el)).toContain("Este endereço é reservado pelo sistema.");
    expect(calls).not.toContain("GET /site/slug-available");

    type(el.querySelector("#nova-pagina-endereco") as HTMLInputElement, "contato");
    await until(() => text(el).includes("Endereço disponível."));
    act(() => (el.querySelector("main form") as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Este endereço já é usado por outra página."));
    expect(text(el)).toContain("Este endereço já é usado por outra página.");
  });

  it("perfil restrito a áreas precisa escolher a área", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, person("Autor RH", grant(["view", "create", "edit"], false))),
      "GET /site/area-options": () => json(200, { items: [{ id: 4, name: "RH" }] }),
      "GET /site/slug-available": () => json(200, { available: true }),
    });
    const el = await render("/admin/site/paginas/nova");
    await until(() => el.querySelector("#nova-pagina-titulo") !== null);
    type(el.querySelector("#nova-pagina-titulo") as HTMLInputElement, "Benefícios");
    await until(() => text(el).includes("Endereço disponível."));
    act(() => (el.querySelector("main form") as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Escolha a área da página."));
    expect(calls).not.toContain("POST /site/pages");
  });
});

describe("ações da página (T093)", () => {
  it("Autor vê o comentário da devolução e envia para revisão", async () => {
    const returned = detail({
      review: {
        state: "returned",
        comment: "Falta a foto da equipe.",
        reviewedBy: edu,
        reviewedAt: "2026-12-04T13:00:00.000Z",
      },
    });
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, AUTOR),
      "GET /site/pages/5": [
        () => json(200, returned),
        () => json(200, detail({ review: { state: "pending" } })),
      ],
      "POST /site/pages/5/submit": () => json(200, { version: 10 }),
    });
    const el = await render("/admin/site/paginas/5");
    await until(() => text(el).includes("Página devolvida"));

    expect(text(el)).toContain("Falta a foto da equipe.");
    expect(text(el)).toContain(`Devolvida por Edu Editor em ${formatDateTime("2026-12-04T13:00:00.000Z")}`);
    // sem publicar: nada de Publicar, Despublicar, Excluir
    expect(buttonByText("Publicar", el)).toBeUndefined();
    expect(buttonByText("Despublicar", el)).toBeUndefined();
    expect(buttonByText("Excluir", el)).toBeUndefined();
    expect(el.querySelector('a[href="#/admin/site/paginas/5/historico"]')?.textContent).toBe("Histórico");

    click(buttonByText("Enviar para revisão", el));
    await until(() => text(el).includes("Em revisão"));
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(bodyOf(post?.[1])).toEqual({ version: 9 });
    expect(buttonByText("Enviar para revisão", el)).toBeUndefined();
  });

  it("Editor devolve com comentário (obrigatório, até 500)", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /site/pages/review-count": () => json(200, { pending: 1 }),
      "GET /site/pages/5": () => json(200, detail({ review: { state: "pending", submittedBy: bia } })),
      "POST /site/pages/5/return": () => json(200, { version: 10 }),
    });
    const el = await render("/admin/site/paginas/5");
    await until(() => buttonByText("Devolver com comentário", el) !== undefined);
    expect(text(el)).toContain("Aguardando publicação — enviada por Bia Autora");
    // sem pré-visualizar, Publicar fica desabilitado e explica por quê
    const publish = buttonByText("Publicar", el);
    expect(publish?.disabled).toBe(true);
    const hint = document.getElementById(publish?.getAttribute("aria-describedby") ?? "");
    expect(hint?.textContent).toContain("Pré-visualize o rascunho antes de publicar");
    expect(buttonByText("Enviar para revisão", el)).toBeUndefined();

    click(buttonByText("Devolver com comentário", el));
    await until(() => document.querySelector('[role="dialog"] textarea') !== null);
    click(buttonByText("Devolver"));
    expect(document.body.textContent).toContain("Escreva o comentário para quem editou.");

    typeArea(document.querySelector('[role="dialog"] textarea') as HTMLTextAreaElement, "  Falta a foto.  ");
    click(buttonByText("Devolver"));
    await until(() => fetch.mock.calls.some(([, init]) => init?.method === "POST"));
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(bodyOf(post?.[1])).toEqual({ comment: "Falta a foto.", version: 9 });
    await until(() => document.querySelector('[role="dialog"]') === null);
  });

  it("Despublicar mostra antes as referências (FR-024a)", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /site/pages/review-count": () => json(200, { pending: 0 }),
      "GET /site/pages/5": () => json(200, detail()),
      "GET /site/pages/5/refs": () =>
        json(200, {
          total: 3,
          incoming: [
            { kind: "nav", where: "live", count: 1 },
            { kind: "page", id: 8, title: "Contato", where: "draft", count: 1 },
          ],
          hidden: { pages: 1 },
        }),
      "POST /site/pages/5/unpublish": () => json(200, { version: 10 }),
    });
    const el = await render("/admin/site/paginas/5");
    await until(() => buttonByText("Despublicar", el) !== undefined);
    click(buttonByText("Despublicar", el));
    await until(() => (document.body.textContent ?? "").includes("Há 3 referências a esta página."));

    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Menu (publicado): 1 link");
    expect(dialog.textContent).toContain("Página Contato (rascunho): 1 link");
    expect(dialog.textContent).toContain("1 página que você não pode ver");
    click(buttonByText("Despublicar", dialog));
    await until(() => fetch.mock.calls.some(([, init]) => init?.method === "POST"));
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(bodyOf(post?.[1])).toEqual({ version: 9 });
  });

  it("Excluir confere as referências, exclui e volta para a lista", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /site/pages/review-count": () => json(200, { pending: 0 }),
      "GET /site/pages/5": () => json(200, detail()),
      "GET /site/pages/5/refs": () => json(200, { total: 0, incoming: [], hidden: { pages: 0 } }),
      "DELETE /site/pages/5": () => new Response(null, { status: 204 }),
      "GET /site/pages": list([]),
    });
    const el = await render("/admin/site/paginas/5");
    await until(() => buttonByText("Excluir", el) !== undefined);
    click(buttonByText("Excluir", el));
    await until(() => (document.body.textContent ?? "").includes("Nenhum menu, cabeçalho, rodapé"));
    click(buttonByText("Excluir", document.querySelector('[role="alertdialog"]') as HTMLElement));
    await until(() => window.location.hash === "#/admin/site/paginas");
    const del = urls(fetch).find((u) => u.pathname.endsWith("/site/pages/5") && u.search);
    expect(del?.searchParams.get("version")).toBe("9");
  });

  it("a página inicial não tem Despublicar nem Excluir; avisos do conteúdo aparecem", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "GET /site/pages/review-count": () => json(200, { pending: 0 }),
      "GET /site/pages/5": () =>
        json(
          200,
          detail({
            isHome: true,
            warnings: [
              { path: "nodes.0.children.0.props.image", kind: "image_missing" },
              { path: "nodes.1.props.link", kind: "broken_link" },
            ],
          }),
        ),
    });
    const el = await render("/admin/site/paginas/5");
    await until(() => text(el).includes("Avisos no conteúdo"));
    expect(text(el)).toContain("Imagem não encontrada; escolha outra (nodes.0.children.0.props.image)");
    expect(text(el)).toContain(
      "Link para uma página que não existe mais ou está despublicada (nodes.1.props.link)",
    );
    expect(text(el)).toContain("Corrija os campos obrigatórios e as imagens antes de publicar.");
    expect(buttonByText("Despublicar", el)).toBeUndefined();
    expect(buttonByText("Excluir", el)).toBeUndefined();
    expect(buttonByText("Tornar inicial", el)).toBeUndefined();
    expect(text(el)).toContain("Esta é a página inicial");
  });
});

/** Monta só as ações (com sessão e notificações), como o editor e a pré-visualização farão. */
async function mountActions(page: PageDetail, previewRev: number | null) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onChanged = vi.fn();
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() =>
    root.render(
      <ToastProvider>
        <SessionProvider>
          <PageActions page={page} previewRev={previewRev} onChanged={onChanged} />
        </SessionProvider>
      </ToastProvider>,
    ),
  );
  await until(() => buttonByText("Publicar", host) !== undefined);
  return { host, onChanged };
}

describe("publicar com o draftRev da pré-visualização (T093)", () => {
  it("envia o draftRev pré-visualizado e avisa quando o rascunho mudou (rev_mismatch)", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "POST /site/pages/5/publish": [
        () => json(409, err("conflict", { reason: "rev_mismatch", message: "O rascunho mudou." })),
        () => json(200, { version: 10, liveVersion: 3 }),
      ],
    });
    const { host, onChanged } = await mountActions(detail(), 4);
    const publish = buttonByText("Publicar", host);
    expect(publish?.disabled).toBe(false);

    click(publish);
    await until(() => text(host).includes("O rascunho mudou desde a pré-visualização"));
    expect(bodyOf(fetch.mock.calls.find(([, i]) => i?.method === "POST")?.[1])).toEqual({
      version: 9,
      draftRev: 4,
    });
    expect(onChanged).toHaveBeenCalled();

    click(buttonByText("Publicar", host));
    await until(() => onChanged.mock.calls.length >= 2);
    expect(text(host)).not.toContain("O rascunho mudou desde a pré-visualização");
  });

  it("recusa de publicação lista os problemas com o caminho do bloco", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, EDITOR),
      "POST /site/pages/5/publish": () =>
        json(
          400,
          err("validation", {
            reason: "content_invalid",
            fields: [{ path: "nodes.0.props.alt", message: "Informe o texto alternativo." }],
          }),
        ),
    });
    const { host } = await mountActions(detail(), 4);
    click(buttonByText("Publicar", host));
    await until(() => text(host).includes("A página ainda não pode ser publicada"));
    expect(text(host)).toContain("nodes.0.props.alt: Informe o texto alternativo.");
  });
});

describe("histórico (T094)", () => {
  const versions = {
    items: [
      {
        number: 3,
        title: "Serviços",
        loginOnly: false,
        createdAt: "2026-12-04T12:00:00.000Z",
        createdBy: edu,
        live: true,
      },
      {
        number: 2,
        title: "Serviços",
        loginOnly: false,
        createdAt: "2026-12-03T09:30:00.000Z",
        createdBy: bia,
        live: false,
      },
    ],
  };

  it("lista as versões com número, data e autor e restaura como rascunho com confirmação", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, AUTOR),
      "GET /site/pages/5": () => json(200, detail()),
      "GET /site/pages/5/versions": () => json(200, versions),
      "POST /site/pages/5/versions/2/restore": () => json(200, { version: 10, rev: 5 }),
    });
    const el = await render("/admin/site/paginas/5/historico");
    await until(() => text(el).includes("Versão 3"));

    expect(el.querySelector("main h1")?.textContent).toBe("Histórico de Serviços");
    const rows = [...el.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
    expect(rows[0]).toContain("Versão 3");
    expect(rows[0]).toContain("No ar");
    expect(rows[0]).toContain(formatDateTime("2026-12-04T12:00:00.000Z"));
    expect(rows[0]).toContain("Edu Editor");
    expect(rows[1]).toContain("Bia Autora");

    const restore = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Restaurar a versão 2 como rascunho"]',
    );
    click(restore ?? undefined);
    await until(() => document.querySelector('[role="alertdialog"]') !== null);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Restaurar a versão 2 como rascunho?",
    );
    click(buttonByText("Restaurar", document.querySelector('[role="alertdialog"]') as HTMLElement));
    await until(() => fetch.mock.calls.some(([, i]) => i?.method === "POST"));
    expect(bodyOf(fetch.mock.calls.find(([, i]) => i?.method === "POST")?.[1])).toEqual({ version: 9 });
  });

  it("contrast_insufficient explica e lista as combinações", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, AUTOR),
      "GET /site/pages/5": () => json(200, detail()),
      "GET /site/pages/5/versions": () => json(200, versions),
      "POST /site/pages/5/versions/2/restore": () =>
        json(
          400,
          err("validation", {
            reason: "contrast_insufficient",
            fields: [
              { path: "nodes.0", ratio: 2.15, minimum: 4.5, foreground: "#777777", background: "#ffffff" },
            ],
          }),
        ),
    });
    const el = await render("/admin/site/paginas/5/historico");
    await until(() => text(el).includes("Versão 2"));
    click(
      el.querySelector<HTMLButtonElement>('button[aria-label="Restaurar a versão 2 como rascunho"]') ??
        undefined,
    );
    await until(() => document.querySelector('[role="alertdialog"]') !== null);
    click(buttonByText("Restaurar", document.querySelector('[role="alertdialog"]') as HTMLElement));
    await until(() => text(el).includes("não pode ser restaurada com o tema atual"));
    expect(text(el)).toContain("nodes.0: contraste 2,15:1 entre #777777 e #FFFFFF; o mínimo é 4,5:1");
  });

  it("sem editar, a lista aparece sem Restaurar", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, person("Leitor", grant(["view"]))),
      "GET /site/pages/5": () => json(200, detail()),
      "GET /site/pages/5/versions": () => json(200, versions),
    });
    const el = await render("/admin/site/paginas/5/historico");
    await until(() => text(el).includes("Versão 3"));
    expect(el.querySelector('button[aria-label^="Restaurar"]')).toBeNull();
  });
});
