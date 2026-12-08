import { ACTIONS } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { acceptedChannels } from "../src/core/http/session-middleware.ts";
import type { RouteDefinition, SessionChannel } from "../src/core/modules/types.ts";
import { ROUTE_FIXTURES, routeKey } from "./fixtures/routes.ts";
import { createTestApp, fillPath, type GrantSpec, type TestApp, type TestSession } from "./helpers/app.ts";

/**
 * Varredura de autorização (T035, SC-003, FR-018): toda rota registrada declara o tipo de
 * acesso e tem fixture; cada rota protegida é exercitada como anônimo, sem permissão, com
 * permissão e com troca de senha obrigatória. Cada história acrescenta as fixtures das suas rotas
 * em `test/fixtures/routes.ts` (fora do pacote de produção, T114).
 *
 * Fase 002 (T013): toda rota é chamada também com uma sessão `site` (canal não aceito → `401`
 * nas rotas que exigem sessão, e o mesmo resultado do anônimo nas públicas) e, nas rotas de
 * recurso com restrição por área, com um perfil restrito a uma área ("Editor Comunicação"). As
 * verificações principais usam o canal que a rota aceita (`panel`, ou `site` nas rotas só do site).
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
  const query = typeof f.query === "function" ? await f.query(t.ctx, actor) : f.query;
  return t.request(route.method, fillPath(route.path, params), {
    ...(session ? { session } : {}),
    ...(f.body !== undefined ? { body: typeof f.body === "function" ? f.body(t.ctx) : f.body } : {}),
    ...(f.rawBody ? { rawBody: f.rawBody } : {}),
    ...(query ? { query } : {}),
  });
}

/**
 * Perfil restrito a área ("Editor Comunicação"): todas as ações de todo recurso com restrição
 * por área, mas só na área "Comunicação" (e, nas rotas de recurso sem área, também a
 * ação da rota, já que a área não se aplica). Chamado em toda rota protegida:
 * - rota de recurso com área: o item da fixture pode estar fora da área, então o resultado aceito
 *   é o esperado, `403` (escrita fora do alcance) ou `404` (leitura fora do alcance); nunca `401`
 *   nem erro interno. Uma fixture pode fixar o resultado em `expectAreaRestricted`;
 * - rota de recurso sem área: a restrição não se aplica, resultado esperado;
 * - `adminOnly`: `403`; `authenticated`: resultado esperado.
 */
async function checkAreaRestricted(
  t: TestApp,
  route: RouteDefinition,
  expected: number,
  session: (o: Parameters<TestApp["userSession"]>[0]) => Promise<TestSession>,
) {
  const area = t.createArea("Comunicação");
  const grants: GrantSpec[] = t.ctx.resources
    .all()
    .filter((r) => r.areaScoped && !r.adminOnly)
    .flatMap((r) =>
      r.actions.map((action) => ({ resource: r.id, action, scope: "all" as const, areaIds: [area] })),
    );
  const access = route.access;
  const def = "resource" in access ? t.ctx.resources.get(access.resource) : undefined;
  if ("resource" in access && !def?.areaScoped) {
    grants.push({ resource: access.resource, action: access.action, scope: "all" });
  }
  const editor = await session({ role: t.createRole("Editor Comunicação", grants) });
  const res = await call(t, route, editor);
  const what = "perfil restrito a área";
  if ("adminOnly" in access) return expectStatus(res, 403, what);
  if (!def?.areaScoped) return expectStatus(res, expected, what);
  const pinned = fixtureOf(route)?.expectAreaRestricted;
  if (pinned !== undefined) return expectStatus(res, pinned, what);
  if (![expected, 403, 404].includes(res.status)) {
    throw new Error(`${what}: esperava ${expected}, 403 ou 404, recebeu ${res.status} ${await res.text()}`);
  }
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
    const channels = acceptedChannels(route);
    // canal das verificações principais: o painel, salvo nas rotas que só aceitam o site
    const channel: SessionChannel = channels.includes("panel") ? "panel" : "site";
    const session = (o: Parameters<TestApp["userSession"]>[0] = {}) => t.userSession({ ...o, channel });

    if ("public" in route.access) {
      await expectStatus(await call(t, route, undefined), expected, "anônimo em rota pública");
      // sessão do site numa rota pública: aceita, ou tratada como "sem sessão" (mesmo resultado)
      const site = await t.userSession({ role: "admin", channel: "site" });
      await expectStatus(await call(t, route, site), expected, "sessão site em rota pública");
      return;
    }

    await expectStatus(await call(t, route, undefined), 401, "anônimo");

    // canal não aceito pela rota → tratado como ausente (401), mesmo com todas as permissões
    for (const other of ["panel", "site"] as const) {
      if (channels.includes(other)) continue;
      const wrong = await t.userSession({ role: "admin", channel: other });
      await expectStatus(await call(t, route, wrong), 401, `sessão ${other} (canal não aceito)`);
    }

    if ("resource" in route.access) {
      const denied = await session({ role: everyGrantExcept(t, route.access) });
      await expectStatus(await call(t, route, denied), 403, "sem a permissão");
      const allowed = await session({
        role: [{ resource: route.access.resource, action: route.access.action, scope: "all" }],
      });
      await expectStatus(await call(t, route, allowed), expected, "com a permissão");
    } else if ("adminOnly" in route.access) {
      const notAdmin = await session({ role: everyGrantExcept(t) });
      await expectStatus(await call(t, route, notAdmin), 403, "não administrador");
    } else {
      // permissão conferida no serviço (ex.: `POST /site/preview`): a fixture fixa a recusa
      const anyUser = await session({ role: [] });
      const noGrants = fixtureOf(route)?.expectNoGrants ?? expected;
      await expectStatus(await call(t, route, anyUser), noGrants, "autenticado sem permissões");
    }

    await checkAreaRestricted(t, route, expected, session);

    const admin = await session({ role: "admin" });
    await expectStatus(await call(t, route, admin), expected, "administrador");

    const mustChange = await session({ role: "admin", mustChangePassword: true });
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
