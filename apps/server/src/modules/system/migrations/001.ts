import { settingDefaults } from "@nexhub/shared";
import type { Migration } from "../../../core/db/migrator.ts";

// data-model.md, módulo `system`: system_settings (system_migrations é do migrador do núcleo).
export const m001: Migration = {
  version: 1,
  up(db) {
    db.exec(`CREATE TABLE system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL CHECK (json_valid(value)),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      updated_at TEXT NOT NULL,
      updated_by INTEGER
    ) STRICT`);
    const insert = db.prepare(
      "INSERT INTO system_settings (key, value, version, updated_at, updated_by) VALUES (?, ?, 1, ?, NULL)",
    );
    const now = new Date().toISOString();
    for (const [key, value] of Object.entries(settingDefaults)) {
      insert.run(key, JSON.stringify(value), now);
    }
  },
};
