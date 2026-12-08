import { expect } from "vitest";
import { createTestApp, type TestApp, type TestSession } from "./app.ts";

/** Peças dos testes de cobertura da auditoria (SC-008, FR-035): um evento por ação administrativa. */

// biome-ignore lint/suspicious/noExplicitAny: respostas JSON inspecionadas livremente nos testes de API
export type Json = Record<string, any>;

export interface Expected {
  action: string;
  outcome: "success" | "denied" | "error";
  username: string;
}

function eventsOf(t: TestApp, action: string) {
  return t.db
    .get()
    .prepare("SELECT username, outcome FROM audit_events WHERE action = ? ORDER BY id")
    .all(action) as Array<{ username: string; outcome: string }>;
}

/** Roda `fn` e confere que surgiu exatamente um evento novo da ação, com usuário e resultado. */
export async function expectOneEvent(t: TestApp, e: Expected, fn: () => Promise<unknown>) {
  const before = eventsOf(t, e.action).length;
  await fn();
  const after = eventsOf(t, e.action);
  expect(after.length - before, `${e.action}: um evento novo`).toBe(1);
  expect(after.at(-1), e.action).toEqual({ username: e.username, outcome: e.outcome });
}

/** Ambiente de cada caso da fase 002: app novo, com um administrador logado no painel. */
export interface PhaseEnv {
  t: TestApp;
  admin: TestSession;
  asAdmin(method: string, path: string, body?: unknown): Promise<Response>;
}

/** Ação que deve gerar exatamente um evento, e a chamada que a produz. */
export interface PhaseCase {
  expected: Expected;
  /** Campos esperados no `summary` do evento novo (data-model.md, "Auditoria"). */
  summary?: Json | (() => Json);
  run(env: PhaseEnv): Promise<unknown>;
}

/** `summary` do último evento da ação. */
function lastSummary(t: TestApp, action: string): Json {
  const row = t.db
    .get()
    .prepare("SELECT summary FROM audit_events WHERE action = ? ORDER BY id DESC LIMIT 1")
    .get(action) as { summary: string };
  return JSON.parse(row.summary) as Json;
}

export async function okJson(res: Response, status: number): Promise<Json> {
  const text = await res.text();
  expect(res.status, text).toBe(status);
  return text ? (JSON.parse(text) as Json) : {};
}

/** Ações distintas já gravadas com o prefixo (ex.: `site.`). */
function actionsWithPrefix(t: TestApp, prefix: string): string[] {
  return (
    t.db
      .get()
      .prepare("SELECT DISTINCT action FROM audit_events WHERE substr(action, 1, ?) = ? ORDER BY action")
      .all(prefix.length, prefix) as Array<{ action: string }>
  ).map((r) => r.action);
}

export async function runPhaseCases(prefix: string, cases: PhaseCase[]) {
  const t = await createTestApp();
  const admin = t.loginAs(await t.createUser({ role: "admin", username: "chefe" }));
  const env: PhaseEnv = {
    t,
    admin,
    asAdmin: (method, path, body) =>
      t.request(method, path, { session: admin, ...(body !== undefined ? { body } : {}) }),
  };
  for (const c of cases) {
    expect(c.expected.action.startsWith(prefix), `${c.expected.action} fora de ${prefix}*`).toBe(true);
    await expectOneEvent(t, c.expected, () => c.run(env));
    if (c.summary) {
      const want = typeof c.summary === "function" ? c.summary() : c.summary;
      expect(lastSummary(t, c.expected.action), `${c.expected.action}: summary`).toMatchObject(want);
    }
  }
  // nenhuma ação do prefixo sem caso declarado (nem a semente, nem efeitos colaterais)
  const declared = new Set(cases.map((c) => c.expected.action));
  expect(actionsWithPrefix(t, prefix).filter((a) => !declared.has(a))).toEqual([]);
}
