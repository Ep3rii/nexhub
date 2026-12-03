import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import { shortName } from "./routes.ts";

// US6: nome do site público (T105), manifest do PWA (T107a) e alteração do nome (T106).

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
type Json = Record<string, any>;
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

describe("site público", () => {
  it("GET /public/site devolve só o nome, sem sessão", async () => {
    const t = await createTestApp();
    const res = await t.request("GET", "/public/site");
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ name: expect.any(String) });
  });

  it("o manifest usa o nome atual do site, ícones e escopo do site público", async () => {
    const t = await createTestApp();
    const admin = await t.userSession({ role: "admin" });
    const version = (await json(await t.request("GET", "/settings", { session: admin }))).versions.site;
    expect(
      (
        await t.request("PATCH", "/settings/site", {
          session: admin,
          body: { name: "Intranet da Prefeitura", version },
        })
      ).status,
    ).toBe(200);

    const res = await t.request("GET", "/public/manifest.webmanifest");
    expect(res.headers.get("content-type")).toMatch(/application\/manifest\+json/);
    const m = await json(res);
    expect(m).toMatchObject({
      name: "Intranet da Prefeitura",
      short_name: "Intranet",
      start_url: "/#/",
      scope: "/",
      display: "standalone",
      lang: "pt-BR",
    });
    expect(m.icons.map((i: Json) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(m.icons.some((i: Json) => i.purpose === "maskable")).toBe(true);
    expect((await json(await t.request("GET", "/public/site"))).name).toBe("Intranet da Prefeitura");
  });

  it("PATCH /settings/site: só administrador, com versão, auditado, nome validado", async () => {
    const t = await createTestApp();
    const admin = await t.userSession({ role: "admin", username: "chefe" });
    const other = await t.userSession({ role: [{ resource: "access.users", action: "view", scope: "all" }] });
    const version = (await json(await t.request("GET", "/settings", { session: admin }))).versions.site;

    expect(
      (await t.request("PATCH", "/settings/site", { session: other, body: { name: "X", version } })).status,
    ).toBe(403);
    const empty = await t.request("PATCH", "/settings/site", {
      session: admin,
      body: { name: "   ", version },
    });
    expect(empty.status).toBe(400);
    expect((await json(empty)).error.fields.name).toBe("Informe o nome do site.");

    const ok = await t.request("PATCH", "/settings/site", {
      session: admin,
      body: { name: "  Portal RH  ", version },
    });
    expect(await json(ok)).toEqual({ site: { name: "Portal RH" }, version: version + 1 });
    const stale = await t.request("PATCH", "/settings/site", {
      session: admin,
      body: { name: "Outro", version },
    });
    expect(stale.status).toBe(409);

    const event = t.db
      .get()
      .prepare("SELECT username, summary FROM audit_events WHERE action = 'system.settings.site'")
      .get() as { username: string; summary: string };
    expect(event.username).toBe("chefe");
    expect(JSON.parse(event.summary)).toEqual({ nome: { de: expect.any(String), para: "Portal RH" } });
  });

  it.each([
    ["Intranet", "Intranet"],
    ["Intranet da Prefeitura", "Intranet"],
    ["Superintendência Regional", "Superintend…"],
  ])("nome curto de %s", (name, short) => expect(shortName(name)).toBe(short));
});
