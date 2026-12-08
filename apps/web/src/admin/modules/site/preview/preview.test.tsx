import { THEME_SEED } from "@nexhub/shared/site/theme";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { initCspNonce } from "../../../../csp.ts";
import { err, fakeFetch, json, me, render, text, until } from "../../../test-utils.tsx";
import {
  clearPreviewedRevs,
  forgetPreviewedRev,
  pageKey,
  previewedRev,
  rememberPreviewedRev,
} from "./index.ts";
import { warningText } from "./PreviewView.tsx";
import { previewCss } from "./stylesheet.ts";

/** Pré-visualização (T091; FR-018, FR-010b; research R3, R22). */

const person = { id: 1, displayName: "Ana Admin" };

const textNode = (id: string, words: string, style?: unknown) => ({
  id,
  type: "Text",
  props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: words }] }] } },
  ...(style ? { style } : {}),
});

const doc = (scope: string, nodes: unknown[]) => ({ format: 1, scope, types: { Text: 1 }, nodes });

const draftDoc = doc("page", [textNode("corpo001", "Corpo do rascunho", { padding: { y: "4" } })]);

function pageDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    slug: "servicos",
    slugLocked: false,
    isHome: false,
    areaId: null,
    owner: person,
    draft: {
      title: "Serviços",
      loginOnly: false,
      doc: draftDoc,
      rev: 7,
      savedAt: "2026-12-05T10:00:00.000Z",
      savedBy: person,
    },
    live: null,
    review: { state: "none" },
    warnings: [],
    theme: { versionId: 1, doc: THEME_SEED },
    version: 3,
    ...overrides,
  };
}

function previewResponse(overrides: Record<string, unknown> = {}) {
  return {
    doc: draftDoc,
    nav: [
      { id: "menu0001", label: "Contato", link: { kind: "page", pageId: 2, slug: "contato" } },
      { id: "menu0002", label: "Serviços", link: { kind: "page", pageId: 5, slug: "servicos" } },
    ],
    header: doc("header", [
      textNode("cabeca01", "Cabeçalho do site", { bg: { color: { token: "primary" } } }),
    ]),
    footer: doc("footer", [textNode("rodape01", "Rodapé do site")]),
    theme: THEME_SEED,
    warnings: [],
    ...overrides,
  };
}

type Body = { target: string; doc: unknown; globals: string; as?: string };

/** Rotas da tela; devolve os corpos enviados a `POST /site/preview`. */
function routes(preview: Array<() => Response> = [() => json(200, previewResponse())]) {
  const bodies: Body[] = [];
  const queue = [...preview];
  const { calls } = fakeFetch({
    "GET /auth/me": () => json(200, me()),
    "GET /site/pages/review-count": () => json(200, { pending: 0 }),
    "GET /site/pages/5": () => json(200, pageDetail()),
    "GET /public/site": () => json(200, { name: "Portal da Prefeitura" }),
    "POST /site/preview": (init) => {
      bodies.push(JSON.parse(String(init?.body)) as Body);
      const next = queue.length > 1 ? queue.shift() : queue[0];
      return (next as () => Response)();
    },
  });
  return { bodies, calls };
}

const frame = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-testid="preview-site"]');
const radio = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll("label")].find((l) => l.textContent === label)?.querySelector("input") as
    | HTMLInputElement
    | undefined;
const choose = (el: HTMLElement, label: string) => act(() => radio(el, label)?.click());

afterEach(() => {
  clearPreviewedRevs();
  document.head.querySelector('meta[property="csp-nonce"]')?.remove();
  initCspNonce();
});

describe("bloco Diretório na pré-visualização", () => {
  it("busca os dados como visitante ou com o login do painel, conforme Ver como", async () => {
    const page = {
      format: 1,
      scope: "page",
      types: { Directory: 1 },
      nodes: [{ id: "dir00001", type: "Directory", props: { kinds: ["department"], categoryIds: [] } }],
    };
    const sent: (RequestCredentials | undefined)[] = [];
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /site/pages/review-count": () => json(200, { pending: 0 }),
      "GET /site/pages/5": () => json(200, pageDetail()),
      "GET /public/site": () => json(200, { name: "Portal" }),
      "POST /site/preview": () => json(200, previewResponse({ doc: page })),
      "GET /public/directory": (init) => {
        sent.push(init?.credentials);
        return json(200, {
          visibility: {},
          categories: [],
          departments: [{ id: 1, name: "Saúde" }],
          systems: [],
        });
      },
    });
    const el = await render("/admin/site/paginas/5/previa");
    await until(() => frame(el)?.textContent?.includes("Saúde") === true);
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent)).toEqual(new Set(["omit"]));
    expect(frame(el)?.querySelector('input[type="search"]')?.closest("[inert]")).toBeNull();

    choose(el, "Visitante com login");
    await until(() => sent.at(-1) === "same-origin");
    expect(sent.at(-1)).toBe("same-origin");
  });
});

describe("previewCss", () => {
  it("junta tema, cabeçalho, rodapé e corpo, cada um no seu escopo", () => {
    const res = previewResponse();
    const { css, tooLarge } = previewCss({
      theme: res.theme,
      header: res.header,
      footer: res.footer,
      body: res.doc,
    });
    expect(tooLarge).toBe(false);
    expect(css.startsWith(".nx-site{--nx-c-")).toBe(true);
    expect(css).toContain(".nx-s-header .nx-n-cabeca01{background-color:var(--nx-c-primary)");
    expect(css).toContain(".nx-s-page .nx-n-corpo001{");
    expect(css).not.toContain("rodape01"); // sem estilo próprio, sem regra
  });

  it("seção salva é exibida e estilizada como página; entrada malformada não quebra", () => {
    const section = doc("section", [textNode("secao001", "x", { padding: { y: "2" } })]);
    expect(previewCss({ theme: null, header: null, footer: 1, body: section }).css).toContain(
      ".nx-s-page .nx-n-secao001{",
    );
    const { css } = previewCss({ theme: "x", header: [], footer: {}, body: "<style>" });
    expect(css.startsWith(".nx-site{")).toBe(true); // o tema volta à semente
    expect(css).not.toContain("<");
  });
});

describe("draftRev pré-visualizado", () => {
  it("guarda por alvo e por pessoa; ignora valor inválido; esquece", () => {
    rememberPreviewedRev(pageKey(5), 7, 1);
    rememberPreviewedRev("footer", 2, 1);
    expect(previewedRev(pageKey(5), 1)).toBe(7);
    // outra conta na mesma aba não herda a pré-visualização
    expect(previewedRev(pageKey(5), 2)).toBeUndefined();
    rememberPreviewedRev(pageKey(5), 0, 1);
    rememberPreviewedRev(pageKey(5), 1.5, 1);
    expect(previewedRev(pageKey(5), 1)).toBe(7);
    forgetPreviewedRev(pageKey(5));
    expect(previewedRev(pageKey(5), 1)).toBeUndefined();
    expect(previewedRev("footer", 1)).toBe(2);
    clearPreviewedRevs();
    expect(previewedRev("footer", 1)).toBeUndefined();
  });

  it("avisos em texto", () => {
    expect(warningText("globals_live_only")).toBe("Menu, cabeçalho e rodapé aparecem como estão publicados.");
    expect(warningText({ path: "nodes.0", kind: "broken_link", message: "Link quebrado." })).toBe(
      "Link quebrado.",
    );
    expect(warningText({ path: "nodes.0", kind: "image_missing" })).toContain("imagem");
  });
});

describe("tela de pré-visualização da página", () => {
  it("pré-visualiza o rascunho como visitante sem login, com menu, cabeçalho, rodapé e tema", async () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "csp-nonce");
    meta.setAttribute("nonce", "nonce-teste");
    document.head.append(meta);
    initCspNonce();

    const { bodies } = routes();
    const el = await render("/admin/site/paginas/5/previa");
    await until(() => frame(el) !== null);

    expect(bodies).toEqual([{ target: "page", doc: draftDoc, globals: "live", as: "anonymous" }]);
    expect(el.querySelector("h1")?.textContent).toBe("Pré-visualizar: Serviços");
    const site = frame(el) as HTMLElement;
    expect(site.classList.contains("nx-site")).toBe(true);
    expect(site.querySelector("header.nx-header .nx-s-header")?.textContent).toContain("Cabeçalho do site");
    expect(site.querySelector("footer.nx-footer .nx-s-footer")?.textContent).toContain("Rodapé do site");
    expect(site.querySelector("article h1")?.textContent).toBe("Serviços");
    expect(site.querySelector(".nx-s-page .nx-n-corpo001")?.textContent).toBe("Corpo do rascunho");
    // item atual do menu
    const current = site.querySelector('nav a[aria-current="page"]');
    expect(current?.textContent).toBe("Serviços");
    // folhas geradas num único <style nonce>, sem estilo inline
    const styles = el.querySelectorAll("style");
    expect(styles).toHaveLength(1);
    expect(styles[0]?.getAttribute("nonce")).toBe("nonce-teste");
    expect(styles[0]?.textContent).toContain(".nx-s-page .nx-n-corpo001{");
    // (o painel em volta tem a região de avisos da Radix; a prévia em si não tem `style`)
    expect(site.closest("section")?.querySelectorAll("[style]")).toHaveLength(0);
    // a prévia guardou o draftRev para "Publicar"
    expect(previewedRev(pageKey(5), 1)).toBe(7);
    // o nome do site chega para o logo
    expect(text(el)).not.toContain("Carregando a pré-visualização");
  });

  it("três larguras pela classe do contêiner, sem nova requisição", async () => {
    const { bodies } = routes();
    const el = await render("/admin/site/paginas/5/previa");
    await until(() => frame(el) !== null);

    expect(frame(el)?.dataset.width).toBe("desktop");
    expect(frame(el)?.classList.contains("w-[1280px]")).toBe(true);
    choose(el, "Celular (390 px)");
    expect(frame(el)?.dataset.width).toBe("mobile");
    expect(frame(el)?.classList.contains("w-[390px]")).toBe(true);
    expect(frame(el)?.classList.contains("w-[1280px]")).toBe(false);
    choose(el, "Tablet (768 px)");
    expect(frame(el)?.classList.contains("w-[768px]")).toBe(true);
    expect(bodies).toHaveLength(1);
  });

  it("ver como visitante com login e globais em rascunho pedem de novo ao servidor", async () => {
    const { bodies } = routes([
      () => json(200, previewResponse()),
      () => json(200, previewResponse()),
      () =>
        json(
          200,
          previewResponse({
            warnings: [
              {
                path: "",
                kind: "globals_live_only",
                message: "Menu, cabeçalho e rodapé aparecem como estão publicados.",
              },
            ],
          }),
        ),
    ]);
    const el = await render("/admin/site/paginas/5/previa");
    await until(() => frame(el) !== null);

    choose(el, "Visitante com login");
    await until(() => bodies.length === 2 && frame(el) !== null);
    expect(bodies[1]).toMatchObject({ as: "login", globals: "live" });

    choose(el, "Rascunhos");
    await until(() => bodies.length === 3 && text(el).includes("aparecem como estão publicados"));
    expect(bodies[2]).toMatchObject({ as: "login", globals: "draft" });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain(
      "Menu, cabeçalho e rodapé aparecem como estão publicados.",
    );
  });

  it("links internos não tiram a pessoa do painel", async () => {
    routes();
    const el = await render("/admin/site/paginas/5/previa");
    await until(() => frame(el) !== null);
    const before = window.location.hash;

    const link = [...(frame(el) as HTMLElement).querySelectorAll("nav a")].find(
      (a) => a.textContent === "Contato",
    ) as HTMLAnchorElement;
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => {
      link.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(window.location.hash).toBe(before);
    expect(text(el)).toContain("os links não abrem outras páginas");
  });

  it("links de e-mail e telefone seguem como no site", async () => {
    const node = (id: string, link: unknown) => ({ id, type: "Button", props: { label: id, link } });
    const body = {
      ...draftDoc,
      types: { Button: 1 },
      nodes: [
        node("botao001", { kind: "email", address: "ouvidoria@exemplo.org" }),
        node("botao002", { kind: "tel", number: "(11) 3333-4444" }),
      ],
    };
    routes([() => json(200, previewResponse({ doc: body }))]);
    const el = await render("/admin/site/paginas/5/previa");
    await until(() => frame(el) !== null);

    const links = [
      ...(frame(el) as HTMLElement).querySelectorAll<HTMLAnchorElement>(
        'a[href^="mailto:"], a[href^="tel:"]',
      ),
    ];
    expect(links).toHaveLength(2);
    for (const link of links) {
      // a prévia decide na captura; aqui só se lê a decisão e se evita a navegação do jsdom
      let prevented: boolean | null = null;
      link.addEventListener(
        "click",
        (e) => {
          prevented = e.defaultPrevented;
          e.preventDefault();
        },
        { once: true },
      );
      act(() => {
        link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      expect(prevented).toBe(false);
    }
    expect(text(el)).not.toContain("os links não abrem outras páginas");
  });

  it("falha da pré-visualização mostra o erro e deixa tentar de novo; nada é guardado", async () => {
    const { bodies } = routes([() => json(400, err("content_invalid")), () => json(200, previewResponse())]);
    const el = await render("/admin/site/paginas/5/previa");
    await until(() => text(el).includes("Mensagem do servidor."));

    expect(frame(el)).toBeNull();
    expect(previewedRev(pageKey(5), 1)).toBeUndefined();
    const retry = [...el.querySelectorAll("button")].find((b) => b.textContent === "Tentar de novo");
    act(() => retry?.click());
    await until(() => frame(el) !== null);
    expect(bodies).toHaveLength(2);
    expect(previewedRev(pageKey(5), 1)).toBe(7);
  });

  it("página inexistente ou sem acesso: o erro da leitura, sem pedir a prévia", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /site/pages/review-count": () => json(200, { pending: 0 }),
      "GET /site/pages/9": () => json(404, err("not_found")),
    });
    const el = await render("/admin/site/paginas/9/previa");
    await until(() => text(el).includes("Mensagem do servidor."));
    expect(calls).not.toContain("POST /site/preview");
  });
});
