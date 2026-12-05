import { randomBytes } from "node:crypto";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { GlobalKey } from "@nexhub/shared/schemas/site";
import { transaction } from "../../core/db/connection.ts";
import type { AuditSink, CoreContext, JobDefinition } from "../../core/modules/types.ts";

/**
 * Sessões de edição (T071; data-model.md `site_edit_sessions`; research R25; FR-017a, FR-035).
 *
 * Agrupam os salvamentos automáticos de uma pessoa num documento (página ou global) para a
 * auditoria: o **primeiro** salvamento automático de uma sessão grava o evento de alteração
 * (`site.page.update` ou `site.<chave>.update`) com `{ …, rev, sessao, origem: "auto" }`; os
 * seguintes só atualizam a linha (`last_save_at`, `last_rev`, `saves`).
 *
 * - **Aberta**: `closed_at IS NULL`, último salvamento há no máximo 30 min **e** início há no
 *   máximo 8 h. Uma linha com `closed_at IS NULL` fora disso está **vencida** e é encerrada (na
 *   mesma transação, antes de abrir outra) com `closed_at` = `last_save_at + 30 min`
 *   (`inactivity`) ou `started_at + 8 h` (`max_duration`), o que vier primeiro.
 * - Toda operação roda em `transaction()` do núcleo: chamada de dentro da transação do serviço
 *   (`pages.service.ts`, `globals.service.ts`), vira SAVEPOINT; o evento de auditoria é gravado
 *   na mesma transação do rascunho.
 * - Ligação com os serviços (data-model.md, "Transições"):
 *   - salvamento automático → `autosave()` depois de gravar o rascunho (com o `draft_rev` novo e,
 *     nas páginas, os `campos` sensíveis que mudaram: área, endereço, "somente com login");
 *   - Salvar manual → `closeForUser(alvo, pessoa, "manual_save")` (o evento `origem: "manual"` é
 *     do serviço);
 *   - publicação, envio, devolução e restauração → `closeAll(alvo, motivo)`;
 *   - exclusão da página → as linhas são apagadas com ela (`repo.deletePage`).
 * - `user_id` sem FK (Constituição III): a pessoa pode ser excluída depois.
 */

/** 30 min sem salvamento encerram a sessão (`inactivity`). */
export const EDIT_SESSION_INACTIVITY_MS = 30 * 60_000;
/** Duração máxima da sessão (`max_duration`). */
export const EDIT_SESSION_MAX_DURATION_MS = 8 * 3_600_000;
/** Sessões encerradas há mais disso são apagadas pelo job diário (o evento de auditoria fica). */
export const EDIT_SESSION_RETENTION_DAYS = 180;

export type EditTarget = { kind: "page"; id: number } | { kind: "global"; key: GlobalKey };

/** Motivos de encerramento pedidos pelos serviços (os de tempo e `metadata` são internos). */
export type ExplicitCloseReason = "manual_save" | "publish" | "submit" | "return" | "restore" | "delete";
export type CloseReason = ExplicitCloseReason | "inactivity" | "max_duration" | "metadata";

/** Mudança de um campo de página (`{ de, para }` no `summary.campos`). */
export interface FieldChange {
  de: unknown;
  para: unknown;
}

/** Campos sensíveis cuja mudança num salvamento automático abre sessão nova (research R25). */
export interface SensitiveChanges {
  area?: FieldChange;
  slug?: FieldChange;
  somenteLogin?: FieldChange;
  /**
   * Título que mudou no mesmo salvamento. Sozinho **não** encerra a sessão; só entra nos `campos`
   * do evento quando a sessão nasce por mudança sensível (data-model.md, "Auditoria").
   */
  titulo?: FieldChange;
}

/** Campos cuja mudança encerra a sessão aberta com `metadata` (research R25). */
const SENSITIVE_FIELDS = ["area", "slug", "somenteLogin"] as const;

export interface AutosaveInput {
  target: EditTarget;
  actor: { id: number; username: string };
  /** `draft_rev` gravado por este salvamento. */
  rev: number;
  /** Campos extras do `summary` do evento (ex.: `{ slug }` nas páginas). */
  summary?: Record<string, unknown>;
  /** Só páginas: área, endereço, "somente com login" (e título) que mudaram neste salvamento. */
  changes?: SensitiveChanges;
  ip?: string;
}

export interface AutosaveResult {
  /** `token` da sessão (vai no `summary.sessao` do evento). */
  sessao: string;
  /** `true` quando este salvamento abriu a sessão e gravou o evento de auditoria. */
  opened: boolean;
}

export interface EditSessionRow {
  id: number;
  token: string;
  target_kind: "page" | "global";
  target_id: number;
  target_key: string;
  user_id: number;
  started_at: string;
  last_save_at: string;
  first_rev: number;
  last_rev: number;
  saves: number;
  closed_at: string | null;
  close_reason: CloseReason | null;
}

export interface EditSessionsDeps {
  db: () => DatabaseSync;
  /** Consultas preparadas reaproveitadas (`DbHandle.prepare`); padrão: prepara a cada chamada. */
  prepare?: (sql: string) => StatementSync;
  clock: () => Date;
  audit: AuditSink;
}

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const TOKEN_LENGTH = 12;

/** 12 caracteres base 36 aleatórios (rejeição para evitar viés de módulo). */
export function newSessionToken(): string {
  let out = "";
  while (out.length < TOKEN_LENGTH) {
    for (const b of randomBytes(TOKEN_LENGTH * 2)) {
      if (b < 256 - (256 % ALPHABET.length)) out += ALPHABET[b % ALPHABET.length];
      if (out.length === TOKEN_LENGTH) break;
    }
  }
  return out;
}

/** Colunas do alvo na tabela (CHECK da migração 001). */
function targetCols(t: EditTarget): [kind: "page" | "global", id: number, key: string] {
  return t.kind === "page" ? ["page", t.id, ""] : ["global", 0, t.key];
}

/** Ação, recurso e item do evento de alteração do documento (data-model.md, "Auditoria"). */
function auditTarget(t: EditTarget): { action: string; resource: string; itemId: string } {
  if (t.kind === "page") return { action: "site.page.update", resource: "site.pages", itemId: String(t.id) };
  return {
    action: `site.${t.key}.update`,
    resource: t.key === "nav" ? "site.navigation" : "site.layout",
    itemId: t.key,
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** Momento e motivo do encerramento de uma sessão vencida (o que vier primeiro). */
function expiry(row: Pick<EditSessionRow, "started_at" | "last_save_at">): {
  at: string;
  reason: "inactivity" | "max_duration";
} {
  const idle = Date.parse(row.last_save_at) + EDIT_SESSION_INACTIVITY_MS;
  const max = Date.parse(row.started_at) + EDIT_SESSION_MAX_DURATION_MS;
  return idle <= max ? { at: iso(idle), reason: "inactivity" } : { at: iso(max), reason: "max_duration" };
}

function hasChanges(c: SensitiveChanges | undefined): c is SensitiveChanges {
  return !!c && SENSITIVE_FIELDS.some((k) => c[k] !== undefined);
}

export function createEditSessions(deps: EditSessionsDeps) {
  const db = deps.db;
  const cached = (sql: string): StatementSync => (deps.prepare ? deps.prepare(sql) : db().prepare(sql));

  /** Limites "vencida" para o instante `now`: último salvamento e início mais antigos aceitos. */
  function cutoffs(now: Date): { idle: string; max: string } {
    return {
      idle: iso(now.getTime() - EDIT_SESSION_INACTIVITY_MS),
      max: iso(now.getTime() - EDIT_SESSION_MAX_DURATION_MS),
    };
  }

  /** Encerra as linhas vencidas dadas, com `closed_at` e motivo calculados pela regra única. */
  function closeExpiredRows(rows: EditSessionRow[]): number {
    const stmt = cached(
      "UPDATE site_edit_sessions SET closed_at = ?, close_reason = ? WHERE id = ? AND closed_at IS NULL",
    );
    let n = 0;
    for (const row of rows) {
      const e = expiry(row);
      n += Number(stmt.run(e.at, e.reason, row.id).changes);
    }
    return n;
  }

  /** Vencidas do alvo (e da pessoa, se informada) no instante `now`. */
  function expiredFor(target: EditTarget, userId: number | null, now: Date): EditSessionRow[] {
    const [kind, id, key] = targetCols(target);
    const c = cutoffs(now);
    return cached(
      `SELECT * FROM site_edit_sessions
       WHERE target_kind = ? AND target_id = ? AND target_key = ? AND (? IS NULL OR user_id = ?)
         AND closed_at IS NULL AND (last_save_at < ? OR started_at < ?)`,
    ).all(kind, id, key, userId, userId, c.idle, c.max) as unknown as EditSessionRow[];
  }

  /** Encerra as sessões ainda com `closed_at IS NULL` do alvo (e da pessoa, se informada). */
  function closeOpen(target: EditTarget, userId: number | null, reason: CloseReason, now: Date): number {
    const [kind, id, key] = targetCols(target);
    closeExpiredRows(expiredFor(target, userId, now));
    return Number(
      cached(
        `UPDATE site_edit_sessions SET closed_at = ?, close_reason = ?
         WHERE target_kind = ? AND target_id = ? AND target_key = ? AND (? IS NULL OR user_id = ?)
           AND closed_at IS NULL`,
      ).run(now.toISOString(), reason, kind, id, key, userId, userId).changes,
    );
  }

  /**
   * Núcleo do salvamento automático, sem o evento: encerra a vencida da pessoa; com mudança
   * sensível, encerra a aberta (`metadata`); depois atualiza a aberta ou abre uma nova. Roda dentro
   * da transação de quem chama.
   */
  function track(target: EditTarget, userId: number, rev: number, sensitive: boolean): AutosaveResult {
    const now = deps.clock();
    const at = now.toISOString();
    const [kind, id, key] = targetCols(target);
    closeExpiredRows(expiredFor(target, userId, now));
    if (sensitive) closeOpen(target, userId, "metadata", now);

    const open = cached(
      `SELECT * FROM site_edit_sessions
       WHERE target_kind = ? AND target_id = ? AND target_key = ? AND user_id = ? AND closed_at IS NULL`,
    ).get(kind, id, key, userId) as EditSessionRow | undefined;
    if (open) {
      cached(
        "UPDATE site_edit_sessions SET last_save_at = ?, last_rev = ?, saves = saves + 1 WHERE id = ?",
      ).run(at, rev, open.id);
      return { sessao: open.token, opened: false };
    }

    const token = newSessionToken();
    cached(
      `INSERT INTO site_edit_sessions (token, target_kind, target_id, target_key, user_id, started_at,
         last_save_at, first_rev, last_rev, saves)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).run(token, kind, id, key, userId, at, at, rev, rev);
    return { sessao: token, opened: true };
  }

  return {
    /**
     * Salvamento automático de quem grava o próprio evento (o serviço de páginas, que já monta o
     * `summary` com `slug` e `campos`): mesma regra de `autosave()`, sem gravar a auditoria. O
     * evento cabe a quem chama quando `opened` é `true`.
     */
    track(target: EditTarget, userId: number, rev: number, sensitive: boolean): AutosaveResult {
      return transaction(db(), () => track(target, userId, rev, sensitive));
    },

    /**
     * Salvamento automático já gravado no rascunho: encerra a sessão vencida da pessoa, se houver;
     * com mudança sensível, encerra a aberta (`metadata`); depois atualiza a aberta ou abre uma
     * nova, gravando o evento `origem: "auto"` (com `campos`, quando houve mudança sensível).
     */
    autosave(input: AutosaveInput): AutosaveResult {
      return transaction(db(), () => {
        const sensitive = hasChanges(input.changes);
        const tracked = track(input.target, input.actor.id, input.rev, sensitive);
        if (!tracked.opened) return tracked;
        const token = tracked.sessao;

        const summary: Record<string, unknown> = {
          ...input.summary,
          rev: input.rev,
          sessao: token,
          origem: "auto",
        };
        if (sensitive) {
          const campos: Record<string, FieldChange> = {};
          for (const [k, v] of Object.entries(input.changes ?? {})) if (v !== undefined) campos[k] = v;
          summary.campos = campos;
        }
        deps.audit.record({
          userId: input.actor.id,
          username: input.actor.username,
          ...auditTarget(input.target),
          outcome: "success",
          summary,
          ...(input.ip !== undefined ? { ip: input.ip } : {}),
        });
        return { sessao: token, opened: true };
      });
    },

    /** Salvar manual: encerra a sessão da pessoa no documento (vencida → motivo de tempo). */
    closeForUser(target: EditTarget, userId: number, reason: ExplicitCloseReason = "manual_save"): number {
      return transaction(db(), () => closeOpen(target, userId, reason, deps.clock()));
    },

    /** Publicação, envio, devolução, restauração ou exclusão: encerra as sessões do documento. */
    closeAll(target: EditTarget, reason: ExplicitCloseReason): number {
      return transaction(db(), () => closeOpen(target, null, reason, deps.clock()));
    },

    /** Sessão aberta (não encerrada e não vencida) da pessoa no documento. */
    openSession(target: EditTarget, userId: number): EditSessionRow | undefined {
      const [kind, id, key] = targetCols(target);
      const c = cutoffs(deps.clock());
      return cached(
        `SELECT * FROM site_edit_sessions
         WHERE target_kind = ? AND target_id = ? AND target_key = ? AND user_id = ?
           AND closed_at IS NULL AND last_save_at >= ? AND started_at >= ?`,
      ).get(kind, id, key, userId, c.idle, c.max) as EditSessionRow | undefined;
    },

    /**
     * Job diário: primeiro encerra as vencidas que ninguém retomou (mesma regra do salvamento),
     * depois apaga as encerradas há mais de 180 dias.
     */
    prune(): { closed: number; removed: number } {
      return transaction(db(), () => {
        const now = deps.clock();
        const c = cutoffs(now);
        const expired = cached(
          "SELECT * FROM site_edit_sessions WHERE closed_at IS NULL AND (last_save_at < ? OR started_at < ?)",
        ).all(c.idle, c.max) as unknown as EditSessionRow[];
        const closed = closeExpiredRows(expired);
        const limit = iso(now.getTime() - EDIT_SESSION_RETENTION_DAYS * 86_400_000);
        const removed = Number(
          cached("DELETE FROM site_edit_sessions WHERE closed_at IS NOT NULL AND closed_at < ?").run(limit)
            .changes,
        );
        return { closed, removed };
      });
    },
  };
}

export type EditSessions = ReturnType<typeof createEditSessions>;

/** Job diário `site.edit_sessions.prune` (data-model.md `site_edit_sessions`). */
export function editSessionJobs(ctx: CoreContext, sessions: () => EditSessions): JobDefinition[] {
  return [
    {
      id: "site.edit_sessions.prune",
      dailyAt: "03:40",
      run() {
        const r = sessions().prune();
        ctx.logger.info("Sessões de edição vencidas encerradas e antigas apagadas", {
          encerradas: r.closed,
          removidas: r.removed,
        });
      },
    },
  ];
}
