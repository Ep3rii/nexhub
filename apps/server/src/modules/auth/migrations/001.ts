import type { Migration } from "../../../core/db/migrator.ts";

// data-model.md, módulo `auth`. `user_id` sem FK (o usuário é do módulo `access`).
export const m001: Migration = {
  version: 1,
  up(db) {
    db.exec(`CREATE TABLE auth_sessions (
      id_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      csrf_token TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '' CHECK (length(user_agent) <= 300)
    ) STRICT`);
    db.exec("CREATE INDEX auth_sessions_user ON auth_sessions (user_id)");
    db.exec("CREATE INDEX auth_sessions_expires ON auth_sessions (expires_at)");

    db.exec(`CREATE TABLE auth_login_attempts (
      id INTEGER PRIMARY KEY,
      key TEXT NOT NULL CHECK (key LIKE 'u:%' OR key LIKE 'ip:%'),
      at TEXT NOT NULL,
      success INTEGER NOT NULL CHECK (success IN (0, 1))
    ) STRICT`);
    db.exec("CREATE INDEX auth_login_attempts_key_at ON auth_login_attempts (key, at)");

    db.exec(`CREATE TABLE auth_lockouts (
      key TEXT PRIMARY KEY CHECK (key LIKE 'u:%' OR key LIKE 'ip:%'),
      locked_until TEXT NOT NULL
    ) STRICT`);
  },
};
