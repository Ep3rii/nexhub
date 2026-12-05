import type { Action, Grant, ResourceDefinition, Scope } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import type { AppError } from "../http/errors.ts";
import type { AuditEvent, AuthUser, CoreContext, SessionInfo } from "../modules/types.ts";
import { createAuthz } from "./index.ts";

const RESOURCES: ResourceDefinition[] = [
  {
    id: "test.documents",
    label: "Documentos",
    actions: ["view", "create", "edit", "delete"],
    ownable: true,
    areaScoped: true,
  },
  { id: "test.plain", label: "Simples", actions: ["view", "edit"], ownable: false, areaScoped: false },
  {
    id: "test.secret",
    label: "Segredo",
    actions: ["view"],
    ownable: false,
    areaScoped: false,
    adminOnly: true,
  },
];

function user(id: number, isSystem = false): AuthUser {
  return {
    id,
    username: `u${id}`,
    displayName: `U${id}`,
    role: { id: isSystem ? 1 : 2, name: isSystem ? "Administrador" : "Perfil", isSystem },
    mustChangePassword: false,
  };
}

function grant(resource: string, action: Action, scope: Scope, areaIds?: number[]): Grant {
  return { resource, action, scope, allAreas: areaIds === undefined, areaIds: areaIds ?? [] };
}

function setup(grants: Grant[]) {
  const audit: AuditEvent[] = [];
  const ctx = {
    resources: {
      get: (id: string) => RESOURCES.find((r) => r.id === id),
      all: () => RESOURCES,
    },
    providers: { permissionProvider: { grantsFor: async () => ({ isAdmin: false, grants }) } },
    audit: { record: (e: AuditEvent) => audit.push(e) },
  } as unknown as CoreContext;
  return { authz: createAuthz(ctx), audit };
}

const U = user(42);
const DOCS = "test.documents";

describe("authz.filter — Nenhum/Próprios/Todos × áreas", () => {
  it.each([
    ["sem linha (recurso novo = Nenhum)", [], { all: false, none: true }],
    ["Nenhum", [grant(DOCS, "view", "none")], { all: false, none: true }],
    ["Todos, todas as áreas", [grant(DOCS, "view", "all")], { all: true }],
    ["Próprios, todas as áreas", [grant(DOCS, "view", "own")], { all: false, ownerId: 42 }],
    ["Todos, áreas 1 e 3", [grant(DOCS, "view", "all", [1, 3])], { all: false, areaIds: [1, 3] }],
    ["Próprios, área 2", [grant(DOCS, "view", "own", [2])], { all: false, ownerId: 42, areaIds: [2] }],
    ["Todos, nenhuma área listada = nada", [grant(DOCS, "view", "all", [])], { all: false, none: true }],
    ["Próprios, nenhuma área listada = nada", [grant(DOCS, "view", "own", [])], { all: false, none: true }],
    ["concessão de outra ação não vale", [grant(DOCS, "edit", "all")], { all: false, none: true }],
  ])("%s", async (_name, grants, expected) => {
    const { authz } = setup(grants);
    expect(await authz.filter(U, DOCS, "view")).toEqual(expected);
  });

  it("áreas são ignoradas em recurso sem áreas; `own` inválido vira Nenhum", async () => {
    const { authz } = setup([grant("test.plain", "view", "all", []), grant("test.plain", "edit", "own")]);
    expect(await authz.filter(U, "test.plain", "view")).toEqual({ all: true });
    expect(await authz.filter(U, "test.plain", "edit")).toEqual({ all: false, none: true });
  });

  it("Administrador tem tudo, inclusive recursos adminOnly, sem consultar o provider", async () => {
    const { authz } = setup([]);
    expect(await authz.filter(user(1, true), DOCS, "delete")).toEqual({ all: true });
    expect(await authz.filter(user(1, true), "test.secret", "view")).toEqual({ all: true });
  });

  it("recurso adminOnly é negado a qualquer outro perfil, mesmo com concessão", async () => {
    const { authz } = setup([grant("test.secret", "view", "all")]);
    expect(await authz.filter(U, "test.secret", "view")).toEqual({ all: false, none: true });
  });

  it("recurso desconhecido é erro de programação", async () => {
    const { authz } = setup([]);
    await expect(authz.filter(U, "test.nada", "view")).rejects.toThrow(/desconhecido/);
  });

  it("o resultado não compartilha a lista de áreas do provider", async () => {
    const areas = [5];
    const { authz } = setup([grant(DOCS, "view", "all", areas)]);
    const f = await authz.filter(U, DOCS, "view");
    areas.push(6);
    expect(f).toEqual({ all: false, areaIds: [5] });
  });
});

describe("authz.check", () => {
  const session = (u: AuthUser): SessionInfo => ({
    sessionId: "s",
    csrfToken: "c",
    user: u,
    channel: "panel",
  });

  it("recusa com 403 e audita `denied`", async () => {
    const { authz, audit } = setup([grant(DOCS, "view", "own")]);
    const err = await authz.check(session(U), DOCS, "delete", "10.1.1.1").catch((e: AppError) => e);
    expect((err as AppError).status).toBe(403);
    expect(audit).toEqual([
      {
        userId: 42,
        username: "u42",
        action: "test.documents.delete",
        resource: DOCS,
        outcome: "denied",
        ip: "10.1.1.1",
      },
    ]);
  });

  it("libera quando há qualquer alcance (o escopo fica para o serviço)", async () => {
    const { authz, audit } = setup([grant(DOCS, "view", "own", [2])]);
    await expect(authz.check(session(U), DOCS, "view")).resolves.toBeUndefined();
    expect(audit).toEqual([]);
  });
});
