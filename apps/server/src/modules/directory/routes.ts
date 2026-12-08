import {
  departmentCreateSchema,
  departmentPatchSchema,
  directoryCategoryCreateSchema,
  directoryCategoryListQuerySchema,
  directoryCategoryOrderSchema,
  directoryCategoryPatchSchema,
  directoryCollectionSchema,
  directoryCsvQuerySchema,
  directoryItemOrderSchema,
  directoryListQuerySchema,
  directoryVersionQuerySchema,
  directoryVisibilityUpdateSchema,
  systemCreateSchema,
  systemPatchSchema,
} from "@nexhub/shared";
import type { Context } from "hono";
import { idParam, readJson, requireSession } from "../../core/http/app.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AppEnv, Router } from "../../core/modules/types.ts";
import type { DirectoryActor } from "./actor.ts";
import type { DirectoryService } from "./service.ts";

/**
 * Rotas `/directory/*` do painel (T131; contracts/api.md, "Diretório"): categorias, departamentos,
 * sistemas, ordem, opções de área, visibilidade dos campos e exportação em CSV. A importação e a
 * planilha de exemplo entram na tarefa seguinte.
 */

type C = Context<AppEnv>;

const VIEW = { access: { resource: "directory.entries", action: "view" } } as const;
const CREATE = { access: { resource: "directory.entries", action: "create" } } as const;
const EDIT = { access: { resource: "directory.entries", action: "edit" } } as const;
const DELETE = { access: { resource: "directory.entries", action: "delete" } } as const;
/** Recurso `directory.settings` (data-model.md, "Permissões"): nenhum outro perfil o recebe. */
const ADMIN_ONLY = { access: { adminOnly: true } } as const;

const actorOf = (c: C): DirectoryActor => ({ user: requireSession(c).user, ip: c.get("ip") });
const versionOf = (c: C) => directoryVersionQuerySchema.parse(c.req.query()).version;

export function directoryRoutes(r: Router, s: DirectoryService): void {
  // ------------------------------------------------------------------ categorias

  r.get("/directory/categories", VIEW, (c) =>
    c.json(s.listCategories(directoryCategoryListQuerySchema.parse(c.req.query()).kind)),
  );

  r.post("/directory/categories", CREATE, async (c) =>
    c.json(s.createCategory(actorOf(c), await readJson(c, directoryCategoryCreateSchema)), 201),
  );

  r.patch("/directory/categories/:id", EDIT, async (c) =>
    c.json(s.updateCategory(actorOf(c), idParam(c), await readJson(c, directoryCategoryPatchSchema))),
  );

  r.delete("/directory/categories/:id", DELETE, (c) => {
    s.deleteCategory(actorOf(c), idParam(c), versionOf(c));
    return c.body(null, 204);
  });

  // ------------------------------------------------------------------ departamentos

  r.get("/directory/departments", VIEW, (c) =>
    c.json(s.listDepartments(directoryListQuerySchema.parse(c.req.query()))),
  );

  r.post("/directory/departments", CREATE, async (c) =>
    c.json(s.createDepartment(actorOf(c), await readJson(c, departmentCreateSchema)), 201),
  );

  r.get("/directory/departments/:id", VIEW, (c) => c.json(s.getDepartment(idParam(c))));

  r.patch("/directory/departments/:id", EDIT, async (c) =>
    c.json(s.updateDepartment(actorOf(c), idParam(c), await readJson(c, departmentPatchSchema))),
  );

  r.delete("/directory/departments/:id", DELETE, (c) => {
    s.deleteDepartment(actorOf(c), idParam(c), versionOf(c));
    return c.body(null, 204);
  });

  // ------------------------------------------------------------------ sistemas

  r.get("/directory/systems", VIEW, (c) =>
    c.json(s.listSystems(directoryListQuerySchema.parse(c.req.query()))),
  );

  r.post("/directory/systems", CREATE, async (c) =>
    c.json(s.createSystem(actorOf(c), await readJson(c, systemCreateSchema)), 201),
  );

  r.get("/directory/systems/:id", VIEW, (c) => c.json(s.getSystem(idParam(c))));

  r.patch("/directory/systems/:id", EDIT, async (c) =>
    c.json(s.updateSystem(actorOf(c), idParam(c), await readJson(c, systemPatchSchema))),
  );

  r.delete("/directory/systems/:id", DELETE, (c) => {
    s.deleteSystem(actorOf(c), idParam(c), versionOf(c));
    return c.body(null, 204);
  });

  // ------------------------------------------------------------------ ordem e áreas

  r.put("/directory/:collection/order", EDIT, async (c) => {
    const collection = directoryCollectionSchema.safeParse(c.req.param("collection"));
    if (!collection.success) throw new AppError("not_found");
    const { scope, ids } =
      collection.data === "categories"
        ? await readJson(c, directoryCategoryOrderSchema)
        : await readJson(c, directoryItemOrderSchema);
    s.reorder(actorOf(c), collection.data, scope, ids);
    return c.body(null, 204);
  });

  r.get("/directory/area-options", VIEW, (c) => c.json(s.areaOptions()));

  // ------------------------------------------------------------------ CSV

  r.get("/directory/export.csv", VIEW, (c) => {
    const { kind } = directoryCsvQuerySchema.parse(c.req.query());
    const file = s.exportCsv(actorOf(c), kind);
    return c.body(file.content, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "no-store",
      "X-Total-Rows": String(file.rowCount),
    });
  });

  // ------------------------------------------------------------------ visibilidade dos campos

  r.get("/directory/visibility", ADMIN_ONLY, (c) => c.json(s.visibilitySettings()));

  r.put("/directory/visibility", ADMIN_ONLY, async (c) =>
    c.json(s.updateVisibility(actorOf(c), await readJson(c, directoryVisibilityUpdateSchema))),
  );
}
