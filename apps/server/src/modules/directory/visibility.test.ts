import {
  type DirectoryVisibility,
  type DirectoryVisibilitySettings,
  type DirectoryVisibilityUpdate,
  directoryVisibilitySettingsSchema,
} from "@nexhub/shared";
import type { PublicDirectory } from "@nexhub/shared/site/directory-public";
import { describe, expect, it } from "vitest";
import { createTestApp } from "../../../test/helpers/app.ts";
import type { SessionService } from "../service-contracts.ts";
import { createDirectoryService } from "./service.ts";

/** T118 (visibilidade): `GET` e `PUT /directory/visibility` (contracts/api.md; FR-030). */

interface StoredRow {
  visibility: DirectoryVisibility;
  version: number;
  updated_by: number | null;
  updated_at: string;
}

type UpdateItem = DirectoryVisibilityUpdate["items"][number];

const PHONE_TO_LOGIN: UpdateItem = {
  entity: "department",
  field: "phone",
  visibility: "login",
  version: 1,
};
const URL_TO_HIDDEN: UpdateItem = { entity: "system", field: "url", visibility: "hidden", version: 1 };

async function setup() {
  const t = await createTestApp();
  const admin = await t.userSession({ role: "admin" });
  const db = t.db.get();

  async function read(): Promise<DirectoryVisibilitySettings> {
    const res = await t.request("GET", "/directory/visibility", { session: admin });
    expect(res.status).toBe(200);
    return directoryVisibilitySettingsSchema.parse(await res.json());
  }
  const put = (items: unknown[]): Promise<Response> =>
    t.request("PUT", "/directory/visibility", { session: admin, body: { items } });

  return {
    t,
    admin,
    db,
    read,
    put,
    async save(...items: UpdateItem[]): Promise<DirectoryVisibilitySettings> {
      const res = await put(items);
      const text = await res.text();
      expect(res.status, text).toBe(200);
      return directoryVisibilitySettingsSchema.parse(JSON.parse(text));
    },
    stored: (entity: string, field: string): StoredRow =>
      db
        .prepare(
          `SELECT visibility, version, updated_by, updated_at FROM directory_field_visibility
           WHERE entity = ? AND field = ?`,
        )
        .get(entity, field) as unknown as StoredRow,
    allRows: (): unknown[] =>
      db.prepare("SELECT * FROM directory_field_visibility ORDER BY entity, field").all(),
    auditEvents: () =>
      db
        .prepare(
          `SELECT user_id, ip, resource, outcome, summary FROM audit_events
           WHERE action = 'directory.visibility.update' ORDER BY id`,
        )
        .all()
        .map((event) => ({ ...event, summary: JSON.parse(String(event.summary)) as unknown })),
  };
}

describe("GET /directory/visibility", () => {
  it("devolve todos os campos, na ordem da lista fechada, com o rótulo em pt-BR", async () => {
    const s = await setup();
    const settings = await s.read();
    const labels = (kind: keyof DirectoryVisibilitySettings) =>
      settings[kind].map(({ field, label }) => [field, label]);
    expect(labels("department")).toEqual([
      ["acronym", "Sigla"],
      ["parent", "Departamento superior"],
      ["category", "Categoria"],
      ["phone", "Telefone"],
      ["extension", "Ramal"],
      ["email", "E-mail"],
      ["location", "Local"],
      ["hours", "Horário de atendimento"],
      ["manager", "Responsável"],
    ]);
    expect(labels("system")).toEqual([
      ["url", "Endereço"],
      ["category", "Categoria"],
      ["description", "Descrição"],
      ["department", "Departamento responsável"],
      ["internal", "Tipo (interno ou externo)"],
    ]);
    expect(settings.department.at(-1)).toMatchObject({ visibility: "hidden", version: 1 });
    expect(settings.system[0]).toMatchObject({ visibility: "public", version: 1 });
  });
});

describe("PUT /directory/visibility", () => {
  it("grava as linhas com quem e quando, responde como o GET e audita as mudanças num evento", async () => {
    const s = await setup();
    s.t.clock.advance(60_000);
    const saved = await s.save(PHONE_TO_LOGIN, URL_TO_HIDDEN);

    expect(saved).toEqual(await s.read());
    const written = {
      version: 2,
      updated_by: s.admin.user.id,
      updated_at: s.t.ctx.clock().toISOString(),
    };
    expect(s.stored("department", "phone")).toEqual({ visibility: "login", ...written });
    expect(s.stored("system", "url")).toEqual({ visibility: "hidden", ...written });
    expect(s.stored("department", "email")).toMatchObject({ version: 1, updated_by: null });
    expect(s.auditEvents()).toEqual([
      {
        user_id: s.admin.user.id,
        ip: "127.0.0.1",
        resource: "directory.settings",
        outcome: "success",
        summary: {
          alterados: [
            { entidade: "department", campo: "phone", de: "public", para: "login" },
            { entidade: "system", campo: "url", de: "public", para: "hidden" },
          ],
        },
      },
    ]);
  });

  it("linha com o valor já gravado não sobe a versão nem entra na auditoria", async () => {
    const s = await setup();
    const before = s.allRows();
    const unchanged: UpdateItem = { ...URL_TO_HIDDEN, visibility: "public" };
    await s.save(unchanged);
    await s.save();
    expect(s.allRows()).toEqual(before);
    expect(s.auditEvents()).toEqual([]);

    await s.save(unchanged, PHONE_TO_LOGIN);
    expect(s.stored("system", "url")).toMatchObject({ version: 1, updated_by: null });
    expect(s.auditEvents().map((event) => event.summary)).toEqual([
      { alterados: [{ entidade: "department", campo: "phone", de: "public", para: "login" }] },
    ]);
  });

  it.each([
    ["campo de outro tipo", { ...URL_TO_HIDDEN, field: "manager" }],
    ["campo fora da lista", { ...URL_TO_HIDDEN, field: "name" }],
    ["tipo desconhecido", { ...URL_TO_HIDDEN, entity: "person" }],
    ["visibilidade desconhecida", { ...URL_TO_HIDDEN, visibility: "todos" }],
    ["sem version", { ...URL_TO_HIDDEN, version: undefined }],
    ["campo repetido", { ...PHONE_TO_LOGIN, visibility: "hidden" }],
    ["campo repetido com o mesmo valor", PHONE_TO_LOGIN],
  ])("uma linha inválida não grava nenhuma: %s", async (_case, invalidItem) => {
    const s = await setup();
    const before = s.allRows();
    const res = await s.put([PHONE_TO_LOGIN, invalidItem]);
    expect(res.status).toBe(400);
    const { error } = (await res.json()) as { error: { code: string; fields: Record<string, string> } };
    expect(error.code).toBe("validation");
    expect(Object.keys(error.fields)[0]).toMatch(/^items\.1\./);
    expect(s.allRows()).toEqual(before);
    expect(s.auditEvents()).toEqual([]);
  });

  it.each([
    ["que muda o valor", "hidden"],
    ["com o valor já gravado", "login"],
  ] as const)("version desatualizada em uma linha %s → 409 e nada gravado", async (_case, visibility) => {
    const s = await setup();
    await s.save(PHONE_TO_LOGIN);
    const before = s.allRows();
    const res = await s.put([URL_TO_HIDDEN, { ...PHONE_TO_LOGIN, visibility }]);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "conflict", reason: "version_mismatch" } });
    expect(s.allRows()).toEqual(before);
    expect(s.auditEvents()).toHaveLength(1);
  });

  it("falha na gravação da segunda linha ou da auditoria desfaz tudo", async () => {
    const s = await setup();
    const before = s.allRows();
    const failOn = (event: string) =>
      s.db.exec(`CREATE TRIGGER falha BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'falha simulada'); END`);

    failOn("UPDATE ON directory_field_visibility WHEN new.entity = 'system'");
    expect((await s.put([PHONE_TO_LOGIN, URL_TO_HIDDEN])).status).toBe(500);
    expect(s.allRows()).toEqual(before);

    s.db.exec("DROP TRIGGER falha");
    failOn("INSERT ON audit_events WHEN new.action = 'directory.visibility.update'");
    expect((await s.put([PHONE_TO_LOGIN])).status).toBe(500);
    expect(s.allRows()).toEqual(before);
  });

  it("só o Administrador lê e altera, mesmo com todas as ações de directory.entries", async () => {
    const s = await setup();
    const before = s.allRows();
    const editor = await s.t.userSession({
      role: (["view", "create", "edit", "delete"] as const).map((action) => ({
        resource: "directory.entries",
        action,
        scope: "all" as const,
      })),
    });
    const body = { items: [PHONE_TO_LOGIN] };
    expect((await s.t.request("GET", "/directory/visibility", { session: editor })).status).toBe(403);
    expect((await s.t.request("PUT", "/directory/visibility", { session: editor, body })).status).toBe(403);
    expect(s.allRows()).toEqual(before);
  });

  // a varredura segue o que a rota declara; aqui o canal e a troca de senha ficam fixados
  it.each([
    ["sem sessão", null, 401],
    ["sessão do site", { channel: "site" }, 401],
    ["troca de senha pendente", { mustChangePassword: true }, 403],
  ] as const)("recusa o acesso e não grava: %s", async (_case, login, status) => {
    const s = await setup();
    const before = s.allRows();
    const access = login ? { session: await s.t.userSession({ role: "admin", ...login }) } : {};
    const body = { items: [PHONE_TO_LOGIN] };
    expect((await s.t.request("GET", "/directory/visibility", access)).status).toBe(status);
    expect((await s.t.request("PUT", "/directory/visibility", { ...access, body })).status).toBe(status);
    expect(s.allRows()).toEqual(before);
  });

  it("fora das faixas de IP do painel, nem o Administrador lê ou altera", async () => {
    const t = await createTestApp({ remoteAddress: "203.0.113.9" });
    const session = await t.userSession({ role: "admin" });
    const body = { items: [PHONE_TO_LOGIN] };
    expect((await t.request("GET", "/directory/visibility", { session })).status).toBe(403);
    expect((await t.request("PUT", "/directory/visibility", { session, body })).status).toBe(403);
    expect(createDirectoryService(t.ctx).visibilitySettings().department).toContainEqual(
      expect.objectContaining({ field: "phone", visibility: "public", version: 1 }),
    );
  });

  it("sem o token CSRF não grava", async () => {
    const s = await setup();
    const before = s.allRows();
    const body = { items: [PHONE_TO_LOGIN] };
    const res = await s.t.request("PUT", "/directory/visibility", { session: s.admin, csrf: null, body });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "forbidden", reason: "csrf" } });
    expect(s.allRows()).toEqual(before);
  });

  it("o site reflete a mudança na hora: campo enviado e botão Entrar", async () => {
    const s = await setup();
    createDirectoryService(s.t.ctx).createDepartment(
      { user: s.admin.user },
      { name: "Tecnologia", acronym: "TI", phone: "4000-1234" },
    );
    const loginAvailable = () => s.t.ctx.service<SessionService>("auth").publicLoginAvailable();
    const publicPhone = async (session?: typeof s.admin): Promise<string | undefined> => {
      const res = await s.t.request("GET", "/public/directory", session ? { session } : {});
      return ((await res.json()) as PublicDirectory).departments[0]?.phone;
    };
    expect(loginAvailable()).toBe(false);
    expect(await publicPhone()).toBe("4000-1234");

    await s.save(PHONE_TO_LOGIN);
    expect(loginAvailable()).toBe(true);
    expect(await publicPhone()).toBeUndefined();
    expect(await publicPhone(s.admin)).toBe("4000-1234");

    await s.save({ ...PHONE_TO_LOGIN, visibility: "public", version: 2 });
    expect(loginAvailable()).toBe(false);
    expect(await publicPhone()).toBe("4000-1234");
  });
});
