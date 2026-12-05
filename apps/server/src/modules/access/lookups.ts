import type { DatabaseSync } from "node:sqlite";
import type { AccessService } from "../service-contracts.ts";

/**
 * Consultas do `AccessService` para outros módulos (fase 002; module-contract.md da 001,
 * "Extensões da fase 002"): `site` e `directory` não leem as tabelas de `access` (Princípio III).
 */
export type AccessLookups = Pick<AccessService, "areaExists" | "listActiveAreas" | "displayNames">;

/** Máximo de ids por consulta `IN (...)` (bem abaixo do limite de variáveis do SQLite). */
const CHUNK = 500;

export function createAccessLookups(db: () => DatabaseSync): AccessLookups {
  const prepare = (sql: string) => db().prepare(sql);
  return {
    areaExists(id) {
      if (!Number.isSafeInteger(id) || id < 1) return false;
      return prepare("SELECT 1 FROM access_areas WHERE id = ?").get(id) !== undefined;
    },
    listActiveAreas() {
      const rows = prepare("SELECT id, name FROM access_areas WHERE active = 1").all() as Array<{
        id: number;
        name: string;
      }>;
      return rows
        .map((r) => ({ id: r.id, name: r.name }))
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }) || a.id - b.id);
    },
    displayNames(ids) {
      const out = new Map<number, string>();
      const unique = [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))];
      for (let i = 0; i < unique.length; i += CHUNK) {
        const part = unique.slice(i, i + CHUNK);
        // inclusive desativados: autoria e histórico continuam legíveis
        const rows = prepare(
          `SELECT id, display_name FROM access_users WHERE id IN (${part.map(() => "?").join(",")})`,
        ).all(...part) as Array<{ id: number; display_name: string }>;
        for (const r of rows) out.set(r.id, r.display_name);
      }
      return out;
    },
  };
}
