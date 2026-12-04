import { ACTIONS } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import type { RouteDefinition } from "../src/core/modules/types.ts";
import { ROUTE_FIXTURES, routeKey } from "./fixtures/routes.ts";
import { createTestApp, fillPath, type GrantSpec, type TestApp, type TestSession } from "./helpers/app.ts";

/**
 * Varredura de autorização (T035, SC-003, FR-018): toda rota registrada declara o tipo de
 * acesso e tem fixture; cada rota protegida é exercitada como anônimo, sem permissão, com
 * permissão e com troca de senha obrigatória. Cada história acrescenta as fixtures das suas rotas
 * em `test/fixtures/routes.ts` (fora do pacote de produção, T114).
 */

const boot = await createTestApp();
const routes = boot.core.routes;

const label = routeKey;

function fixtureOf(r: RouteDefinition) {
  return Object.hasOwn(ROUTE_FIXTURES, label(r)) ? ROUTE_FIXTURES[label(r)] : undefined;
}

/** Concessão "Todos, todas as áreas" em toda ação de todo recurso da matriz, menos a indicada. */
function everyGrantExcept(t: TestApp, skip?: { resource: string; action: string }): GrantSpec[] {
  return t.ctx.resources
    .all()
    .filter((r) => !r.adminOnly)
    .flatMap((r) => r.actions.map((action) => ({ resource: r.id, action, scope: "all" as const })))
    .filter((g) => !(skip && g.resource === skip.resource && g.action === skip.action));
}

async function call(t: TestApp, route: RouteDefinition, session: TestSession | undefined) {
  const f = fixtureOf(route);
  if (!f) throw new Error(`sem fixture: ${label(route)}`);
  // anônimo também precisa de um item real (senão o 404 mascararia o 401)
  const actor = session?.user ?? (await t.createUser({ role: "admin" }));
  const params = { ...f.params, ...((await f.setup?.(t.ctx, actor)) ?? {}) };
  return t.request(route.method, fillPath(route.path, params), {
    ...(session ? { session } : {}),
    ...(f.body !== undefined ? { body: typeof f.body === "function" ? f.body(t.ctx) : f.body } : {}),
    ...(f.query ? { query: f.query } : {}),
  });
}

async function expectStatus(res: Response, status: number, what: string) {
  if (res.status !== status) {
    throw new Error(`${what}: esperava ${status}, recebeu ${res.status} ${await res.text()}`);
  }
}

describe("varredura de autorização", () => {
  it("há rotas registradas, incluindo as de teste", () => {
    expect(routes.length).toBeGreaterThanOrEqual(5);
  });

  it.each(routes.map((r) => [label(r), r] as const))("%s declara acesso válido e tem fixture", (_l, r) => {
    const kinds = ["public", "authenticated", "adminOnly", "resource"].filter((k) => k in r.access);
    expect(kinds).toHaveLength(1);
    if ("resource" in r.access) {
      expect(ACTIONS).toContain(r.access.action);
      expect(boot.ctx.resources.get(r.access.resource)).toBeDefined();
    }
    expect(fixtureOf(r), `rota ${label(r)} sem fixture em test/fixtures/routes.ts`).toBeDefined();
  });

  it("toda fixture corresponde a uma rota registrada", () => {
    const registered = new Set(routes.map(label));
    const orphans = Object.keys(ROUTE_FIXTURES).filter((k) => !registered.has(k));
    expect(orphans, "fixtures de rotas que não existem mais").toEqual([]);
  });

  it.each(routes.map((r) => [label(r), r] as const))("%s respeita a matriz", async (_l, r) => {
    const t = await createTestApp();
    const route = t.core.routes.find((x) => x.method === r.method && x.path === r.path) as RouteDefinition;
    const expected = fixtureOf(route)?.expect ?? 200;

    if ("public" in route.access) {
      await expectStatus(await call(t, route, undefined), expected, "anônimo em rota pública");
      return;
    }

    await expectStatus(await call(t, route, undefined), 401, "anônimo");

    if ("resource" in route.access) {
      const denied = await t.userSession({ role: everyGrantExcept(t, route.access) });
      await expectStatus(await call(t, route, denied), 403, "sem a permissão");
      const allowed = await t.userSession({
        role: [{ resource: route.access.resource, action: route.access.action, scope: "all" }],
      });
      await expectStatus(await call(t, route, allowed), expected, "com a permissão");
    } else if ("adminOnly" in route.access) {
      const notAdmin = await t.userSession({ role: everyGrantExcept(t) });
      await expectStatus(await call(t, route, notAdmin), 403, "não administrador");
    } else {
      const anyUser = await t.userSession({ role: [] });
      await expectStatus(await call(t, route, anyUser), expected, "autenticado sem permissões");
    }

    const admin = await t.userSession({ role: "admin" });
    await expectStatus(await call(t, route, admin), expected, "administrador");

    const mustChange = await t.userSession({ role: "admin", mustChangePassword: true });
    const res = await call(t, route, mustChange);
    if (route.allowDuringPasswordChange) {
      await expectStatus(res, expected, "troca obrigatória em rota liberada");
    } else {
      await expectStatus(res, 403, "troca de senha obrigatória");
      expect(((await res.json()) as { error: { code: string; reason?: string } }).error.reason).toBe(
        "must_change_password",
      );
    }
  });
});
