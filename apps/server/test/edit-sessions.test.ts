import { describe, expect, it } from "vitest";
import type { AuthUser } from "../src/core/modules/types.ts";
import {
  EDIT_SESSION_INACTIVITY_MS,
  EDIT_SESSION_MAX_DURATION_MS,
  EDIT_SESSION_RETENTION_DAYS,
  type EditSessionRow,
  type EditTarget,
  type ExplicitCloseReason,
  type SensitiveChanges,
} from "../src/modules/site/edit-sessions.ts";
import { siteInternals } from "../src/modules/site/index.ts";
import { createTestApp, type TestApp } from "./helpers/app.ts";

/**
 * T054: sessões de edição do salvamento automático (FR-017a, FR-035, research R25; data-model.md
 * `site_edit_sessions`). Os testes usam o serviço `edit-sessions.ts` como `pages.service.ts` o usa
 * (autosave depois de gravar o rascunho; `closeForUser` no Salvar manual; `closeAll` em
 * publicação, envio, devolução e restauração), com o relógio falso do app de teste.
 */

const MIN = 60_000;
const DAY = 86_400_000;
const DOC = JSON.stringify({ format: 1, scope: "page", types: {}, nodes: [] });

interface AuditRow {
  at: string;
  user_id: number | null;
  action: string;
  resource: string;
  item_id: string | null;
  summary: Record<string, unknown>;
}

async function setup() {
  const t = await createTestApp();
  const { repo, editSessions } = siteInternals(t.ctx);
  const author = await t.createUser({ username: "autora" });
  const other = await t.createUser({ username: "outra" });
  const pageId = repo.insertPage(
    {
      slug: "sobre",
      ownerId: author.id,
      areaId: null,
      title: "Sobre",
      loginOnly: false,
      doc: DOC,
      createdFromTemplate: null,
    },
    author.id,
    t.clock.now().toISOString(),
    [],
  );
  const page: EditTarget = { kind: "page", id: pageId };
  let rev = 1;

  /** Salvamento automático de página, como o serviço faz depois de gravar o rascunho. */
  const autosave = (user: AuthUser = author, changes?: SensitiveChanges, target: EditTarget = page) =>
    editSessions.autosave({
      target,
      actor: { id: user.id, username: user.username },
      rev: ++rev,
      summary: target.kind === "page" ? { slug: "sobre" } : {},
      ...(changes ? { changes } : {}),
      ip: "127.0.0.1",
    });

  const events = (action = "site.page.update"): AuditRow[] =>
    (
      t.db
        .get()
        .prepare(
          "SELECT at, user_id, action, resource, item_id, summary FROM audit_events WHERE action = ? ORDER BY id",
        )
        .all(action) as Array<Omit<AuditRow, "summary"> & { summary: string }>
    ).map((r) => ({ ...r, summary: JSON.parse(r.summary) as Record<string, unknown> }));

  const sessions = (): EditSessionRow[] =>
    t.db.get().prepare("SELECT * FROM site_edit_sessions ORDER BY id").all() as unknown as EditSessionRow[];

  const openRows = (userId?: number) =>
    sessions().filter((s) => s.closed_at === null && (userId === undefined || s.user_id === userId));

  return { t, repo, editSessions, author, other, page, autosave, events, sessions, openRows };
}

const runPrune = async (t: TestApp) => {
  const job = t.core.jobs.find((j) => j.id === "site.edit_sessions.prune");
  expect(job).toBeDefined();
  await job?.run(new AbortController().signal);
};

describe("sessões de edição (T054)", () => {
  it("três salvamentos automáticos seguidos geram um único evento `auto` com `sessao`", async () => {
    const { t, author, page, autosave, events, sessions } = await setup();
    const first = autosave();
    t.clock.advance(30_000);
    const second = autosave();
    t.clock.advance(30_000);
    const third = autosave();

    expect(first.opened).toBe(true);
    expect(second).toEqual({ sessao: first.sessao, opened: false });
    expect(third).toEqual({ sessao: first.sessao, opened: false });
    expect(first.sessao).toMatch(/^[0-9a-z]{12}$/);

    const ev = events();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      user_id: author.id,
      resource: "site.pages",
      item_id: String(page.kind === "page" ? page.id : 0),
    });
    expect(ev[0]?.summary).toEqual({ slug: "sobre", rev: 2, sessao: first.sessao, origem: "auto" });

    const [row] = sessions();
    expect(row).toMatchObject({
      token: first.sessao,
      target_kind: "page",
      target_key: "",
      user_id: author.id,
      first_rev: 2,
      last_rev: 4,
      saves: 3,
      closed_at: null,
      close_reason: null,
    });
    expect(row?.last_save_at).toBe(t.clock.now().toISOString());
  });

  it("o Salvar manual encerra a sessão (`manual_save`) e o automático seguinte abre outra com evento novo", async () => {
    const { t, editSessions, author, page, autosave, events, sessions } = await setup();
    const a = autosave();
    autosave();
    t.clock.advance(MIN);
    // o serviço grava o próprio evento `origem: "manual"`; a sessão só é encerrada
    expect(editSessions.closeForUser(page, author.id)).toBe(1);
    const closedAt = t.clock.now().toISOString();
    expect(editSessions.openSession(page, author.id)).toBeUndefined();

    t.clock.advance(MIN);
    const b = autosave();
    expect(b.opened).toBe(true);
    expect(b.sessao).not.toBe(a.sessao);
    expect(events().map((e) => e.summary.sessao)).toEqual([a.sessao, b.sessao]);
    expect(sessions()[0]).toMatchObject({
      token: a.sessao,
      close_reason: "manual_save",
      closed_at: closedAt,
    });
    expect(sessions()[1]).toMatchObject({ token: b.sessao, closed_at: null, saves: 1 });
  });

  it.each<ExplicitCloseReason>(["publish", "submit", "return", "restore"])(
    "`%s` encerra as sessões abertas do documento de todas as pessoas",
    async (reason) => {
      const { t, editSessions, author, other, page, autosave, events, openRows, sessions } = await setup();
      const a = autosave(author);
      const b = autosave(other);
      expect(openRows()).toHaveLength(2);
      t.clock.advance(MIN);

      expect(editSessions.closeAll(page, reason)).toBe(2);
      expect(openRows()).toHaveLength(0);
      for (const s of sessions()) {
        expect(s.close_reason).toBe(reason);
        expect(s.closed_at).toBe(t.clock.now().toISOString());
      }

      const c = autosave(author);
      expect(c.opened).toBe(true);
      expect(new Set([a.sessao, b.sessao, c.sessao]).size).toBe(3);
      expect(events()).toHaveLength(3);
    },
  );

  it("a exclusão da página apaga as sessões dela", async () => {
    const { repo, author, other, page, autosave, sessions } = await setup();
    autosave(author);
    autosave(other);
    expect(sessions()).toHaveLength(2);
    const id = page.kind === "page" ? page.id : 0;
    expect(repo.deletePage(id, repo.page(id)?.version ?? 0)).toBe(true);
    expect(sessions()).toHaveLength(0);
  });

  it("30 min sem salvamento encerram por inatividade, com `closed_at` = último salvamento + 30 min", async () => {
    const { t, editSessions, author, page, autosave, events, sessions } = await setup();
    const a = autosave();
    t.clock.advance(5 * MIN);
    autosave();
    const lastSave = t.clock.now().getTime();

    // exatamente 30 min depois a sessão ainda está aberta
    t.clock.advance(EDIT_SESSION_INACTIVITY_MS);
    expect(editSessions.openSession(page, author.id)?.token).toBe(a.sessao);
    expect(autosave().sessao).toBe(a.sessao);

    t.clock.advance(EDIT_SESSION_INACTIVITY_MS + 1);
    expect(editSessions.openSession(page, author.id)).toBeUndefined();
    const b = autosave();
    expect(b.opened).toBe(true);
    expect(sessions()[0]).toMatchObject({
      token: a.sessao,
      close_reason: "inactivity",
      closed_at: new Date(lastSave + 2 * EDIT_SESSION_INACTIVITY_MS).toISOString(),
      saves: 3,
    });
    expect(events()).toHaveLength(2);
  });

  it("a sessão dura no máximo 8 h (`max_duration`, `closed_at` = início + 8 h)", async () => {
    const { t, autosave, events, sessions } = await setup();
    const start = t.clock.now().getTime();
    const a = autosave();
    // salva a cada 20 min: nunca fica inativa
    while (t.clock.now().getTime() + 20 * MIN <= start + EDIT_SESSION_MAX_DURATION_MS) {
      t.clock.advance(20 * MIN);
      expect(autosave().sessao).toBe(a.sessao);
    }
    t.clock.advance(20 * MIN);
    const b = autosave();
    expect(b.opened).toBe(true);
    expect(sessions()[0]).toMatchObject({
      token: a.sessao,
      close_reason: "max_duration",
      closed_at: new Date(start + EDIT_SESSION_MAX_DURATION_MS).toISOString(),
    });
    expect(events().map((e) => e.summary.sessao)).toEqual([a.sessao, b.sessao]);
  });

  it.each<[string, SensitiveChanges]>([
    ["área", { area: { de: null, para: 7 } }],
    ["endereço", { slug: { de: "sobre", para: "quem-somos" } }],
    ["somente com login", { somenteLogin: { de: false, para: true } }],
  ])("mudar %s encerra com `metadata` e o evento novo traz `campos`", async (_label, changes) => {
    const { t, author, autosave, events, sessions, openRows } = await setup();
    const a = autosave();
    t.clock.advance(30_000);
    const b = autosave(author, changes);
    expect(b.opened).toBe(true);
    expect(b.sessao).not.toBe(a.sessao);
    expect(sessions()[0]).toMatchObject({
      token: a.sessao,
      close_reason: "metadata",
      closed_at: t.clock.now().toISOString(),
    });
    expect(openRows(author.id).map((s) => s.token)).toEqual([b.sessao]);
    const ev = events();
    expect(ev).toHaveLength(2);
    expect(ev[0]?.summary.campos).toBeUndefined();
    expect(ev[1]?.summary).toMatchObject({ origem: "auto", sessao: b.sessao, campos: changes });

    // o automático seguinte sem mudança sensível continua na sessão nova, sem evento
    expect(autosave().sessao).toBe(b.sessao);
    expect(events()).toHaveLength(2);
  });

  it("só o título mudando não abre sessão; junto de mudança sensível, entra nos `campos`", async () => {
    const { t, author, autosave, events } = await setup();
    const a = autosave();
    t.clock.advance(30_000);
    expect(autosave(author, { titulo: { de: "Sobre", para: "Quem somos" } })).toEqual({
      sessao: a.sessao,
      opened: false,
    });
    expect(events()).toHaveLength(1);

    const changes: SensitiveChanges = {
      slug: { de: "sobre", para: "quem-somos" },
      titulo: { de: "Quem somos", para: "Quem somos nós" },
    };
    const b = autosave(author, changes);
    expect(b.opened).toBe(true);
    expect(events()[1]?.summary.campos).toEqual(changes);
  });

  it("existe no máximo uma sessão aberta por documento e pessoa", async () => {
    const { t, author, other, page, autosave, openRows } = await setup();
    autosave(author);
    autosave(other);
    expect(openRows(author.id)).toHaveLength(1);
    expect(openRows(other.id)).toHaveLength(1);

    // vencida: o salvamento seguinte encerra antes de abrir outra (mesma transação)
    t.clock.advance(EDIT_SESSION_INACTIVITY_MS + MIN);
    autosave(author);
    expect(openRows(author.id)).toHaveLength(1);

    // o índice único parcial barra uma segunda linha aberta
    const at = t.clock.now().toISOString();
    expect(() =>
      t.db
        .get()
        .prepare(
          `INSERT INTO site_edit_sessions (token, target_kind, target_id, user_id, started_at, last_save_at, first_rev, last_rev)
           VALUES ('zzzzzzzzzzzz', 'page', ?, ?, ?, ?, 1, 1)`,
        )
        .run(page.kind === "page" ? page.id : 0, author.id, at, at),
    ).toThrow();
  });

  it("globais: um evento `site.<chave>.update` por sessão, no recurso certo", async () => {
    const { author, autosave, events, sessions } = await setup();
    const nav: EditTarget = { kind: "global", key: "nav" };
    const header: EditTarget = { kind: "global", key: "header" };
    const n = autosave(author, undefined, nav);
    autosave(author, undefined, nav);
    autosave(author, undefined, header);
    expect(events("site.nav.update")).toEqual([
      expect.objectContaining({
        resource: "site.navigation",
        item_id: "nav",
        summary: { rev: 2, sessao: n.sessao, origem: "auto" },
      }),
    ]);
    expect(events("site.header.update")).toEqual([
      expect.objectContaining({ resource: "site.layout", item_id: "header" }),
    ]);
    expect(sessions().map((s) => [s.target_kind, s.target_id, s.target_key])).toEqual([
      ["global", 0, "nav"],
      ["global", 0, "header"],
    ]);
  });

  it("job `site.edit_sessions.prune`: encerra as abandonadas pela mesma regra e apaga depois de 180 dias", async () => {
    const { t, author, other, page, autosave, sessions, editSessions } = await setup();
    const third = await t.createUser({ username: "terceira" });

    // abandonada por inatividade (autora)
    const idle = autosave(author);
    const idleLast = t.clock.now().getTime();

    // abandonada por duração máxima (outra): salva a cada 25 min por mais de 8 h
    const max = autosave(other);
    const maxStart = t.clock.now().getTime();
    while (t.clock.now().getTime() + 25 * MIN < maxStart + EDIT_SESSION_MAX_DURATION_MS) {
      t.clock.advance(25 * MIN);
      autosave(other);
    }
    t.clock.advance(10 * MIN); // passou de 8 h desde o início, menos de 30 min do último salvamento
    // ainda aberta (terceira), salva agora
    const live = autosave(third);

    await runPrune(t);
    const byToken = new Map(sessions().map((s) => [s.token, s]));
    expect(byToken.get(idle.sessao)).toMatchObject({
      close_reason: "inactivity",
      closed_at: new Date(idleLast + EDIT_SESSION_INACTIVITY_MS).toISOString(),
    });
    expect(byToken.get(max.sessao)).toMatchObject({
      close_reason: "max_duration",
      closed_at: new Date(maxStart + EDIT_SESSION_MAX_DURATION_MS).toISOString(),
    });
    expect(byToken.get(live.sessao)).toMatchObject({ closed_at: null, close_reason: null });
    expect(editSessions.openSession(page, third.id)?.token).toBe(live.sessao);

    // 180 dias depois do encerramento: apagadas; antes disso, mantidas
    t.clock.advance(EDIT_SESSION_RETENTION_DAYS * DAY - 9 * 3_600_000);
    await runPrune(t);
    expect(sessions().map((s) => s.token)).toEqual([idle.sessao, max.sessao, live.sessao]);
    // a da terceira foi encerrada agora pelo job (inatividade)
    expect(sessions()[2]?.close_reason).toBe("inactivity");

    // encerradas: autora em início + 30 min, outra em início + 8 h, terceira em início + 8 h 35 min
    t.clock.advance(9 * 3_600_000 + 10 * MIN);
    await runPrune(t);
    expect(sessions().map((s) => s.token)).toEqual([live.sessao]);

    t.clock.advance(EDIT_SESSION_RETENTION_DAYS * DAY);
    await runPrune(t);
    expect(sessions()).toHaveLength(0);
  });
});
