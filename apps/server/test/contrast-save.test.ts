import type { DocNode } from "@nexhub/shared/site/doc";
import { describe, expect, it } from "vitest";
import { siteInternals } from "../src/modules/site/index.ts";
import { createTestApp, type TestApp, type TestSession } from "./helpers/app.ts";
import { buildDoc, imageNode, sectionNode, textNode } from "./helpers/site-docs.ts";

/**
 * T053: contraste ao gravar (D2, FR-010, US7-2; research R24; quickstart, cenário 36). O
 * `PUT /site/pages/:id/draft` confere o contraste do documento com o tema publicado e recusa com
 * `400 validation` + `reason` (`contrast_insufficient` ou `contrast_image_overlay`) e `fields` em
 * lista com o caminho do nó e a medição (contracts/api.md, "`reason` novos").
 */

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;

type Overlay = { color: { token: "secondary" } | { hex: string }; opacity: 60 | 75 | 90 };

interface Env {
  t: TestApp;
  admin: TestSession;
  pageId: number;
  /** `version` atual da página (avança a cada gravação aceita). */
  version: number;
  themeVersionId: number;
}

let slugSeq = 0;

async function setup(): Promise<Env> {
  const t = await createTestApp();
  const admin = t.loginAs(await t.createUser({ role: "admin" }));
  const created = await t.request("POST", "/site/pages", {
    session: admin,
    body: { title: "Contraste", slug: `contraste-${++slugSeq}` },
  });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as Json;
  const page = (await (await t.request("GET", `/site/pages/${id}`, { session: admin })).json()) as Json;
  return { t, admin, pageId: id, version: page.version, themeVersionId: page.theme.versionId };
}

/** Grava o documento (com os nós dados na raiz) e devolve status e corpo; avança `version` se aceito. */
async function save(env: Env, nodes: DocNode[], extra: Json = {}): Promise<{ status: number; body: Json }> {
  const res = await env.t.request("PUT", `/site/pages/${env.pageId}/draft`, {
    session: env.admin,
    body: {
      title: "Contraste",
      loginOnly: false,
      doc: buildDoc("page", nodes),
      version: env.version,
      ...extra,
    },
  });
  const body = (await res.json()) as Json;
  if (res.status === 200) env.version = body.version;
  return { status: res.status, body };
}

/** Seção de uma coluna com o nó dado (o caminho do nó é `nodes[0].children[0].children[0]`). */
const inSection = (n: DocNode, style?: DocNode["style"]): DocNode[] => [
  sectionNode([[n]], style ? { style } : {}),
];
const NODE_PATH = "nodes[0].children[0].children[0]";

const coloredText = (hex: string) => textNode("Texto colorido", { style: { text: { color: { hex } } } });

/**
 * Seção com imagem de fundo (id 1, inexistente: só aviso no rascunho) e um texto dentro. Com
 * véu livre (hex), a cor automática é o `text` do tema (escura): o texto leva a cor dada.
 */
const overImage = (overlay?: Overlay, textHex?: string): DocNode[] =>
  inSection(textHex ? coloredText(textHex) : textNode("Sobre a foto"), {
    bg: { image: { imageId: 1, fit: "cover", position: "center", ...(overlay ? { overlay } : {}) } },
  });

describe("contraste ao gravar o rascunho (T053, quickstart 36)", () => {
  it("#999999 sobre #ffffff → 400 contrast_insufficient com path, ratio, minimum, foreground e background", async () => {
    const env = await setup();
    const { status, body } = await save(env, inSection(coloredText("#999999")));
    expect(status).toBe(400);
    expect(body.error.code).toBe("validation");
    expect(body.error.reason).toBe("contrast_insufficient");
    const field = (body.error.fields as Json[]).find((f) => f.path === NODE_PATH);
    expect(field).toMatchObject({ minimum: 4.5, foreground: "#999999", background: "#ffffff" });
    expect(field?.ratio).toBeGreaterThan(2.8);
    expect(field?.ratio).toBeLessThan(2.9);
    expect(field?.message).toContain("o mínimo é 4,5:1");
    // nada foi gravado
    expect(env.version).toBe(1);
  });

  it("#595959 (7,0:1) é aceito", async () => {
    const env = await setup();
    const { status, body } = await save(env, inSection(coloredText("#595959")));
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.rev).toBe(2);
  });

  it("texto sobre imagem de fundo sem véu → contrast_image_overlay no nó da seção", async () => {
    const env = await setup();
    const { status, body } = await save(env, overImage());
    expect(status).toBe(400);
    expect(body.error.reason).toBe("contrast_image_overlay");
    expect(body.error.fields).toContainEqual(
      expect.objectContaining({ path: "nodes[0]", field: "style.bg.image.overlay" }),
    );
  });

  it("véu escuro de 75 % com a cor do tema (`secondary`) é aceito", async () => {
    const env = await setup();
    const { status, body } = await save(env, overImage({ color: { token: "secondary" }, opacity: 75 }));
    expect(status, JSON.stringify(body)).toBe(200);
    // a imagem 1 não existe: no rascunho é só aviso
    expect(body.warnings).toContainEqual(expect.objectContaining({ kind: "image_missing" }));
  });

  it("véu livre: aceito se o pior caso passa, recusado se não passa", async () => {
    const env = await setup();
    // véu preto de 75 %: texto branco passa sobre imagem clara e escura
    const dark = await save(env, overImage({ color: { hex: "#000000" }, opacity: 75 }, "#ffffff"));
    expect(dark.status, JSON.stringify(dark.body)).toBe(200);
    // véu branco de 60 %: sobre imagem clara o texto branco some
    const weak = await save(env, overImage({ color: { hex: "#ffffff" }, opacity: 60 }, "#ffffff"));
    expect(weak.status).toBe(400);
    expect(weak.body.error.reason).toBe("contrast_insufficient");
    // sem cor no texto, o véu livre usa o `text` do tema (escuro), ilegível sobre o véu preto
    const auto = await save(env, overImage({ color: { hex: "#000000" }, opacity: 75 }));
    expect(auto.status).toBe(400);
    expect(auto.body.error.fields[0]).toMatchObject({ path: NODE_PATH, background: "#000000" });
  });

  it("legenda de Image com cor livre ilegível (#fefefe) é recusada como qualquer texto", async () => {
    const env = await setup();
    const image = imageNode(1, "Fachada", { style: { text: { color: { hex: "#fefefe" } } } });
    image.props.caption = "Sede, vista da rua";
    const { status, body } = await save(env, inSection(image));
    expect(status).toBe(400);
    expect(body.error.reason).toBe("contrast_insufficient");
    expect(body.error.fields).toContainEqual(
      expect.objectContaining({ path: NODE_PATH, foreground: "#fefefe", background: "#ffffff" }),
    );
    // sem legenda, a cor não se aplica a texto nenhum
    delete image.props.caption;
    expect((await save(env, inSection(image))).status).toBe(200);
  });

  it("themeVersionId antigo devolve o tema publicado atual (na recusa e na gravação aceita)", async () => {
    const env = await setup();
    // o editor abriu com o tema da semente; depois disso o tema é publicado de novo
    const stale = env.themeVersionId;
    const { repo } = siteInternals(env.t.ctx);
    const theme = repo.global("theme");
    if (!theme) throw new Error("tema ausente");
    const republished = repo.publishGlobal(
      "theme",
      { version: theme.version, draftRev: theme.draft_rev },
      env.admin.user.id,
      env.t.ctx.clock().toISOString(),
      [],
    );
    if (!republished.ok) throw new Error(`publicação do tema falhou (${republished.reason})`);
    const currentId = repo.liveGlobal("theme")?.id;
    expect(currentId).toBeGreaterThan(stale);

    const refused = await save(env, inSection(coloredText("#999999")), { themeVersionId: stale });
    expect(refused.status).toBe(400);
    expect(refused.body.error.theme).toMatchObject({ versionId: currentId });
    expect(refused.body.error.theme.doc.colors).toBeTruthy();

    const accepted = await save(env, inSection(coloredText("#595959")), { themeVersionId: stale });
    expect(accepted.status).toBe(200);
    expect(accepted.body.theme).toMatchObject({ versionId: currentId });

    // com o tema atual, a resposta não repete o tema
    const current = await save(env, inSection(coloredText("#999999")), { themeVersionId: currentId });
    expect(current.status).toBe(400);
    expect(current.body.error.theme).toBeUndefined();
  });
});
