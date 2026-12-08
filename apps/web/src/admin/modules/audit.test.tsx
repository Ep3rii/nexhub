import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AuditEventDto, AuditFacets, MeResponse } from "@nexhub/shared";
import { act } from "react";
import { describe, expect, it } from "vitest";
import {
  buttonByText,
  captureDownloads,
  err,
  fakeFetch,
  json,
  me,
  menuLabels,
  render,
  text,
  type,
  until,
} from "../test-utils.tsx";
import { actionLabel, eventLabel, filterLabel, resourceLabel } from "./audit/labels.ts";

/** Tela de auditoria (T102) contra a API simulada. */

function event(over: Partial<AuditEventDto> = {}): AuditEventDto {
  return {
    id: 1,
    at: "2026-12-02T12:00:00.000Z",
    userId: 7,
    username: "ana",
    ip: "10.0.0.5",
    action: "access.user.create",
    resource: "access.users",
    itemId: "9",
    outcome: "success",
    summary: { usuario: "bia", perfil: "Editor" },
    ...over,
  };
}
const facets: AuditFacets = {
  actions: ["access.user.create", "auth.login"],
  resources: ["access.users"],
  users: [{ id: 7, username: "ana" }],
};
const page = (items: AuditEventDto[], total = items.length) => ({ items, page: 1, pageSize: 25, total });

const auditor = (): MeResponse =>
  me({
    isAdmin: false,
    permissions: [{ resource: "audit.events", action: "view", scope: "all", allAreas: true, areaIds: [] }],
    user: { ...me().user, role: { id: 3, name: "Auditores", isSystem: false } },
  });

describe("auditoria", () => {
  it("quem tem a permissão da matriz vê o menu e a lista com nomes em português", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, auditor()),
      "GET /audit": () =>
        json(
          200,
          page([
            event(),
            event({ id: 2, action: "access.users.create", outcome: "denied", username: "leo" }),
          ]),
        ),
      "GET /audit/facets": () => json(200, facets),
    });
    const el = await render("/admin/auditoria");
    await until(() => text(el).includes("Usuário criado"));
    expect(menuLabels(el)).toEqual(["Início", "Auditoria"]);
    expect(text(el)).toContain("Sem permissão: Usuários (criar)");
    expect(text(el)).toContain("Recusado");
    expect(buttonByText("Exportar CSV", el)).toBeDefined();
  });

  it("filtrar por período manda o início do dia local e o dia seguinte como fim; a exportação usa os mesmos filtros", async () => {
    const queries: string[] = [];
    const exports: string[] = [];
    const saved = captureDownloads();
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /audit/facets": () => json(200, facets),
    });
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/audit")) {
        queries.push(url.search);
        return json(200, page([event()]));
      }
      if (url.pathname.endsWith("/audit/export.csv")) {
        exports.push(url.search);
        return new Response("data;usuario\n", {
          status: 200,
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="auditoria-20261204.csv"',
          },
        });
      }
      return original(input, init);
    }) as typeof fetch;

    const el = await render("/admin/auditoria");
    await until(() => text(el).includes("Usuário criado"));
    type(el.querySelector("#audit-from") as HTMLInputElement, "2026-11-01");
    type(el.querySelector("#audit-to") as HTMLInputElement, "2026-11-30");
    act(() => (el.querySelector("search form") as HTMLFormElement).requestSubmit());
    await until(() => queries.length > 1);

    const q = new URLSearchParams(queries.at(-1));
    expect(q.get("from")).toBe(new Date(2026, 10, 1).toISOString());
    expect(q.get("to")).toBe(new Date(2026, 11, 1).toISOString());
    expect(q.get("page")).toBe("1");
    act(() => buttonByText("Exportar CSV", el)?.click());
    await until(() => saved.length > 0);
    expect(new URLSearchParams(exports[0]).get("from")).toBe(q.get("from"));
    expect(new URLSearchParams(exports[0]).get("to")).toBe(q.get("to"));
    expect(saved[0]?.name).toBe("auditoria-20261204.csv");
    expect(text(el)).not.toContain("Exportação incompleta");
  });

  it("exportação cortada em 100 mil linhas avisa; erro da API vira mensagem, não arquivo (revisão T118 j)", async () => {
    const saved = captureDownloads();
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /audit": () => json(200, page([event()])),
      "GET /audit/facets": () => json(200, facets),
      "GET /audit/export.csv": [
        () =>
          new Response("a;b\n", {
            status: 200,
            headers: { "content-type": "text/csv", "x-truncated": "true", "x-total-rows": "150000" },
          }),
        () => json(503, err("maintenance", { message: "Sistema em manutenção.", ref: "ref-exp" })),
      ],
    });
    const el = await render("/admin/auditoria");
    await until(() => text(el).includes("Usuário criado"));

    act(() => buttonByText("Exportar CSV", el)?.click());
    await until(() => text(el).includes("Exportação incompleta"));
    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toBe("auditoria.csv");
    expect(text(el)).toContain("100 mil linhas de 150.000");

    act(() => buttonByText("Exportar CSV", el)?.click());
    await until(() => text(el).includes("Sistema em manutenção."));
    expect(text(el)).toContain("ref-exp");
    expect(saved).toHaveLength(1);
    expect(text(el)).not.toContain("Exportação incompleta");
  });

  it("fim antes do início é recusado na tela", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /audit": () => json(200, page([])),
      "GET /audit/facets": () => json(200, facets),
    });
    const el = await render("/admin/auditoria");
    await until(() => text(el).includes("Nenhum evento registrado."));
    type(el.querySelector("#audit-from") as HTMLInputElement, "2026-11-30");
    type(el.querySelector("#audit-to") as HTMLInputElement, "2026-11-01");
    const before = calls.filter((c) => c === "GET /audit").length;
    act(() => (el.querySelector("search form") as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("O fim do período deve ser"));
    expect(calls.filter((c) => c === "GET /audit").length).toBe(before);
  });

  it("detalhes mostram IP, item e o resumo", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /audit": () => json(200, page([event()])),
      "GET /audit/facets": () => json(200, facets),
    });
    const el = await render("/admin/auditoria");
    await until(() => el.querySelector('button[aria-label^="Ver detalhes do evento"]') !== null);
    act(() => el.querySelector<HTMLButtonElement>('button[aria-label^="Ver detalhes do evento"]')?.click());
    await until(() => document.body.querySelector('[role="dialog"]') !== null);
    const dialog = text(document.body.querySelector('[role="dialog"]') as HTMLElement);
    expect(dialog).toContain("10.0.0.5");
    expect(dialog).toContain("access.user.create");
    expect(dialog).toContain('"usuario": "bia"');
  });

  it("sem a permissão, o item não aparece", async () => {
    fakeFetch({
      "GET /auth/me": () =>
        json(
          200,
          me({ isAdmin: false, user: { ...me().user, role: { id: 2, name: "Editor", isSystem: false } } }),
        ),
    });
    const el = await render("/admin/auditoria");
    expect(menuLabels(el)).not.toContain("Auditoria");
    expect(text(el)).toContain("Você não tem permissão para acessar esta tela.");
  });
});

describe("nomes das ações", () => {
  it.each([
    ["backup.restore", "Restauração de backup"],
    ["auth.origin", "Requisição recusada: origem inválida"],
    ["auth.csrf", "Requisição recusada: token de segurança (CSRF) inválido"],
    ["auth.must_change_password", "Ação bloqueada: troca de senha obrigatória pendente"],
    ["access.roles.edit", "Sem permissão: Perfis e permissões (editar)"],
    ["algo.desconhecido", "algo.desconhecido"],
  ])("%s", (action, label) => expect(actionLabel(action)).toBe(label));
});

describe('nomes das ações e recursos da fase 002 (data-model.md, "Auditoria")', () => {
  const md = readFileSync(
    join(import.meta.dirname, "../../../../../specs/002-site-builder/data-model.md"),
    "utf8",
  );
  const section = (title: string) => md.split(/^## /m).find((s) => s.startsWith(title)) ?? "";
  // `|` dentro de uma célula vem como `\|`
  const rows = section("Auditoria")
    .split("\n")
    .filter((l) => l.startsWith("| `"))
    .map((l) => l.split(/(?<!\\)\|/).map((c) => c.trim()));
  /** Códigos com ponto entre crases; `a.b.create\|delete` vale por `a.b.create` e `a.b.delete`. */
  const codes = (cell = "") =>
    [...cell.matchAll(/`([a-z_]+\.[^`]+)`/g)].flatMap(([, code = ""]) => {
      const [first = "", ...rest] = code.split("\\|");
      return [first, ...rest.map((verb) => first.slice(0, first.lastIndexOf(".") + 1) + verb)];
    });
  const actions = [...new Set(rows.flatMap((r) => codes(r[1])))];
  const resources = [
    ...new Set([
      ...rows.flatMap((r) => codes(r[2])),
      ...[...section("Permissões").matchAll(/\{ id: "([^"]+)"/g)].map((m) => m[1] as string),
    ]),
  ];

  it("a leitura da seção encontra as ações e os recursos", () => {
    expect(actions).toEqual(
      expect.arrayContaining([
        "site.page.create",
        "site.theme.restore",
        "directory.category.delete",
        "auth.password",
      ]),
    );
    expect(actions.length).toBeGreaterThanOrEqual(46);
    expect([...resources].sort()).toEqual([
      "directory.entries",
      "directory.settings",
      "site.layout",
      "site.navigation",
      "site.pages",
    ]);
  });

  it("toda ação e todo recurso têm nome em português", () => {
    expect(actions.filter((a) => actionLabel(a) === a)).toEqual([]);
    expect(resources.filter((r) => resourceLabel(r) === r)).toEqual([]);
    expect(actionLabel("directory.entries.view")).toBe("Sem permissão: Diretório (ver)");
  });

  it("o login do site público não aparece como entrada no painel", () => {
    expect(eventLabel(event({ action: "auth.login", summary: { canal: "site" } }))).toBe("Entrada no site");
    expect(eventLabel(event({ action: "auth.logout", summary: { canal: "site" } }))).toBe("Saída do site");
    expect(eventLabel(event({ action: "auth.login", summary: {} }))).toBe("Entrada no painel");
    expect(filterLabel("auth.login")).toBe("Entrada no painel ou no site");
  });
});
