import { z } from "zod";
import { readJson } from "../../src/core/http/app.ts";
import { AppError } from "../../src/core/http/errors.ts";
import type { Authz, CoreContext, ServerModule } from "../../src/core/modules/types.ts";

/**
 * Recurso de teste `test.documents` (ownable + areaScoped) com rotas só de teste (T034).
 * Registrado apenas no app de teste; exercita a autorização ponta a ponta e a varredura T035.
 */

interface DocRow {
  id: number;
  title: string;
  owner_id: number;
  area_id: number | null;
}

type Filter = Awaited<ReturnType<Authz["filter"]>>;

function visible(f: Filter, row: DocRow): boolean {
  if (f.all) return true;
  if (f.none) return false;
  if (f.ownerId !== undefined && row.owner_id !== f.ownerId) return false;
  if (f.areaIds !== undefined && (row.area_id === null || !f.areaIds.includes(row.area_id))) return false;
  return true;
}

export function insertDocument(
  ctx: CoreContext,
  ownerId: number,
  areaId: number | null = null,
  title = "Doc",
): number {
  const res = ctx.db
    .get()
    .prepare("INSERT INTO test_documents (title, owner_id, area_id) VALUES (?, ?, ?)")
    .run(title, ownerId, areaId);
  return Number(res.lastInsertRowid);
}

const createSchema = z.object({
  title: z.string().min(1).max(100),
  areaId: z.number().int().nullable().default(null),
});
const editSchema = z.object({ title: z.string().min(1).max(100) });

export const testDocumentsModule: ServerModule = {
  name: "test",
  migrations: [
    {
      version: 1,
      up(db) {
        db.exec(`CREATE TABLE test_documents (
          id INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          owner_id INTEGER NOT NULL,
          area_id INTEGER
        ) STRICT`);
      },
    },
  ],
  // itens por área, para a exclusão de área recusar com `area_in_use` (FR-023b)
  providers: (ctx) => ({
    areaUsage: [
      {
        async countItemsInArea(areaId) {
          const row = ctx.db
            .get()
            .prepare("SELECT count(*) AS n FROM test_documents WHERE area_id = ?")
            .get(areaId) as { n: number };
          return row.n;
        },
      },
    ],
  }),
  resources: [
    {
      id: "test.documents",
      label: "Documentos de teste",
      actions: ["view", "create", "edit", "delete"],
      ownable: true,
      areaScoped: true,
    },
  ],
  routes(r, ctx) {
    const load = async (c: Parameters<Parameters<typeof r.get>[2]>[0], action: "edit" | "delete") => {
      const session = c.get("session");
      if (!session) throw new AppError("unauthenticated");
      const row = ctx.db
        .get()
        .prepare("SELECT * FROM test_documents WHERE id = ?")
        .get(Number(c.req.param("id"))) as DocRow | undefined;
      // item fora do alcance responde como inexistente (não revela que existe)
      if (!row || !visible(await ctx.authz.filter(session.user, "test.documents", action), row)) {
        throw new AppError("not_found");
      }
      return row;
    };
    const ownDoc = (c: CoreContext, actor: { id: number }) => ({ id: String(insertDocument(c, actor.id)) });

    r.get("/public/test", { access: { public: true }, ipRestricted: false, fixture: { expect: 200 } }, (c) =>
      c.json({ ok: true }),
    );

    r.get(
      "/test/whoami",
      { access: { authenticated: true }, allowDuringPasswordChange: true, fixture: { expect: 200 } },
      (c) => c.json({ username: c.get("session")?.user.username }),
    );

    r.get(
      "/test/documents",
      { access: { resource: "test.documents", action: "view" }, fixture: { expect: 200 } },
      async (c) => {
        const session = c.get("session");
        if (!session) throw new AppError("unauthenticated");
        const f = await ctx.authz.filter(session.user, "test.documents", "view");
        const rows = ctx.db
          .get()
          .prepare("SELECT * FROM test_documents ORDER BY id")
          .all() as unknown as DocRow[];
        return c.json({ items: rows.filter((row) => visible(f, row)).map((row) => row.id) });
      },
    );

    r.post(
      "/test/documents",
      {
        access: { resource: "test.documents", action: "create" },
        fixture: { body: { title: "Novo" }, expect: 201 },
      },
      async (c) => {
        const session = c.get("session");
        if (!session) throw new AppError("unauthenticated");
        const body = await readJson(c, createSchema);
        const f = await ctx.authz.filter(session.user, "test.documents", "create");
        if (!visible(f, { id: 0, title: body.title, owner_id: session.user.id, area_id: body.areaId })) {
          throw new AppError("forbidden");
        }
        return c.json({ id: insertDocument(ctx, session.user.id, body.areaId, body.title) }, 201);
      },
    );

    r.patch(
      "/test/documents/:id",
      {
        access: { resource: "test.documents", action: "edit" },
        fixture: { body: { title: "Editado" }, expect: 200, setup: ownDoc },
      },
      async (c) => {
        const row = await load(c, "edit");
        const body = await readJson(c, editSchema);
        ctx.db.get().prepare("UPDATE test_documents SET title = ? WHERE id = ?").run(body.title, row.id);
        return c.json({ id: row.id, title: body.title });
      },
    );

    r.delete(
      "/test/documents/:id",
      { access: { resource: "test.documents", action: "delete" }, fixture: { expect: 204, setup: ownDoc } },
      async (c) => {
        const row = await load(c, "delete");
        ctx.db.get().prepare("DELETE FROM test_documents WHERE id = ?").run(row.id);
        return c.body(null, 204);
      },
    );
  },
};
