import type { Doc } from "@nexhub/shared/site/doc";
import { describe, expect, it } from "vitest";
import { createTestApp } from "./helpers/app.ts";
import { directoryNode, pageDoc, sectionNode, textNode } from "./helpers/site-docs.ts";

/** T125: validador do bloco `Directory` registrado no `site` (contracts/blocks.md, "Directory"). */

async function setup(opts: Parameters<typeof createTestApp>[0] = {}) {
  const t = await createTestApp(opts);
  const session = await t.userSession({ role: "admin" });
  const post = async (path: string, body: unknown) => {
    const res = await t.request("POST", path, { session, body });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: number }).id;
  };
  const id = await post("/site/pages", { title: "Contatos", slug: "contatos" });
  return {
    t,
    id,
    session,
    category: (kind: string, name: string) => post("/directory/categories", { kind, name }),
    async save(doc: Doc) {
      const page = (await (await t.request("GET", `/site/pages/${id}`, { session })).json()) as {
        version: number;
      };
      return t.request("PUT", `/site/pages/${id}/draft`, {
        session,
        body: { title: "Contatos", loginOnly: false, doc, version: page.version },
      });
    },
  };
}

const PATH = "nodes[0].children[0].children[1]";
const withBlock = (props: Parameters<typeof directoryNode>[0]) =>
  pageDoc([sectionNode([[textNode(), directoryNode(props)]])]);

async function expectRefused(res: Response, message: RegExp) {
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({
    error: {
      code: "validation",
      reason: "content_invalid",
      fields: [{ path: PATH, field: "props.categoryIds", message: expect.stringMatching(message) }],
    },
  });
}

describe("validador do bloco Directory", () => {
  it("categoria inexistente → content_invalid com o caminho do nó", async () => {
    const s = await setup();
    const ok = await s.category("department", "Gestão");
    await expectRefused(await s.save(withBlock({ categoryIds: [ok, 999] })), /não existe/);
  });

  it("categoria de um tipo que o bloco não exibe → recusa", async () => {
    const s = await setup();
    const system = await s.category("system", "Internos");
    await expectRefused(
      await s.save(withBlock({ kinds: ["department"], categoryIds: [system] })),
      /tipo que o bloco não exibe/,
    );
  });

  it("categorias válidas e lista vazia → aceita", async () => {
    const s = await setup();
    const department = await s.category("department", "Gestão");
    const system = await s.category("system", "Internos");
    expect((await s.save(withBlock({ categoryIds: [] }))).status).toBe(200);
    expect((await s.save(withBlock({ kinds: ["system"], categoryIds: [system] }))).status).toBe(200);
    expect((await s.save(withBlock({ categoryIds: [department, system] }))).status).toBe(200);
  });

  it("categoria excluída depois de gravada → recusa ao publicar, pré-visualizar e gravar de novo", async () => {
    const s = await setup();
    const category = await s.category("department", "Gestão");
    const doc = withBlock({ categoryIds: [category] });
    const saved = await s.save(doc);
    expect(saved.status).toBe(200);
    const { version, rev } = (await saved.json()) as { version: number; rev: number };
    const publish = () =>
      s.t.request("POST", `/site/pages/${s.id}/publish`, {
        session: s.session,
        body: { version, draftRev: rev },
      });
    const preview = () =>
      s.t.request("POST", "/site/preview", {
        session: s.session,
        body: { target: "page", doc, globals: "live" },
      });
    expect((await preview()).status).toBe(200);
    const del = await s.t.request("DELETE", `/directory/categories/${category}`, {
      session: s.session,
      query: { version: "1" },
    });
    expect(del.status).toBe(204);
    await expectRefused(await publish(), /não existe/);
    await expectRefused(await preview(), /não existe/);
    await expectRefused(await s.save(doc), /não existe/);
  });

  it("com o módulo directory desligado, o site continua gravando e exibindo", async () => {
    const s = await setup({ without: ["directory"] });
    expect((await s.save(pageDoc([sectionNode([[textNode("Sem diretório")]])]))).status).toBe(200);
    expect((await s.t.request("GET", "/public/chrome")).status).toBe(200);
    expect((await s.t.request("GET", "/public/pages/home")).status).toBe(200);
    expect((await s.t.request("GET", "/public/directory")).status).toBe(404);
  });
});
