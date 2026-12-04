import {
  isSettingKey,
  type SettingKey,
  type SettingValue,
  settingDefaults,
  settingSchemas,
} from "@nexhub/shared";
import { AppError } from "../../core/http/errors.ts";
import type { JobStateStore } from "../../core/jobs/scheduler.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";

interface Row {
  value: string;
  version: number;
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    for (const child of Object.values(v)) deepFreeze(child);
    Object.freeze(v);
  }
  return v;
}

/** Serviço tipado de `system_settings` com controle otimista (data-model.md). */
export function createSettingsService(ctx: CoreContext): SettingsService {
  const assertKey = (key: string): SettingKey => {
    if (!isSettingKey(key)) throw new Error(`Chave de configuração desconhecida: ${key}`);
    return key;
  };

  function read(key: SettingKey): Row | undefined {
    return ctx.db.prepare("SELECT value, version FROM system_settings WHERE key = ?").get(key) as
      | Row
      | undefined;
  }

  /**
   * Valor já validado por chave: as configurações são lidas em toda requisição (faixas de IP,
   * parâmetros de sessão). A linha continua sendo lida (outro processo, como a recuperação local,
   * pode gravar); só o JSON + Zod são poupados quando o texto gravado não mudou.
   */
  const parsed = new Map<SettingKey, { raw: string; value: unknown }>();
  function parse(key: SettingKey, raw: string): unknown {
    const hit = parsed.get(key);
    if (hit && hit.raw === raw) return hit.value;
    // congelado: o mesmo objeto volta para todos; alterar sem copiar daria erro (e não contamina)
    const value = deepFreeze(settingSchemas[key].parse(JSON.parse(raw)));
    parsed.set(key, { raw, value });
    return value;
  }

  function get<K extends SettingKey>(key: K): { value: SettingValue<K>; version: number } {
    assertKey(key);
    const row = read(key);
    if (row) {
      return { value: parse(key, row.value) as SettingValue<K>, version: row.version };
    }
    const fallback = settingDefaults[key];
    if (fallback === undefined) throw new Error(`Configuração "${key}" não definida`);
    return { value: fallback as SettingValue<K>, version: 0 };
  }

  function tryGet<K extends SettingKey>(key: K): SettingValue<K> | undefined {
    assertKey(key);
    const row = read(key);
    if (row) return parse(key, row.value) as SettingValue<K>;
    return settingDefaults[key] as SettingValue<K> | undefined;
  }

  function set<K extends SettingKey>(
    key: K,
    value: SettingValue<K>,
    opts: { expectedVersion?: number; updatedBy?: number | null } = {},
  ): number {
    assertKey(key);
    const parsed = settingSchemas[key].parse(value);
    const db = ctx.db.get();
    const now = ctx.clock().toISOString();
    const json = JSON.stringify(parsed);
    const row = read(key);
    if (opts.expectedVersion !== undefined && (row?.version ?? 0) !== opts.expectedVersion) {
      throw new AppError("conflict", { reason: "version_mismatch" });
    }
    if (!row) {
      db.prepare(
        "INSERT INTO system_settings (key, value, version, updated_at, updated_by) VALUES (?, ?, 1, ?, ?)",
      ).run(key, json, now, opts.updatedBy ?? null);
      return 1;
    }
    const res = db
      .prepare(
        "UPDATE system_settings SET value = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE key = ? AND version = ?",
      )
      .run(json, now, opts.updatedBy ?? null, key, row.version);
    if (res.changes !== 1) throw new AppError("conflict", { reason: "version_mismatch" });
    return row.version + 1;
  }

  return { get, tryGet, set };
}

/** Persistência de `jobs.lastRun` para o agendador (T025). */
export function createJobStateStore(settings: SettingsService): JobStateStore {
  return {
    load: () => ({ ...(settings.tryGet("jobs.lastRun") ?? {}) }),
    save: (state) => {
      settings.set("jobs.lastRun", state);
    },
  };
}
