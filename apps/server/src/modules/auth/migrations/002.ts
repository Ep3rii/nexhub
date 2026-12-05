import type { Migration } from "../../../core/db/migrator.ts";

/**
 * Fase 002 (data-model.md da 002, "Alterações em tabelas da fase 001"):
 * - `auth_sessions.channel` (`panel` | `site`); as sessões existentes ficam `panel`;
 * - `auth_login_attempts` e `auth_lockouts` recriadas com o prefixo `s:` (login do site) no
 *   CHECK da chave, copiando as linhas. O SQLite não altera um CHECK: recria-se a tabela.
 */
export const m002: Migration = {
  version: 2,
  up(db) {
    db.exec(`ALTER TABLE auth_sessions ADD COLUMN channel TEXT NOT NULL DEFAULT 'panel'
      CHECK (channel IN ('panel', 'site'))`);

    db.exec(`CREATE TABLE auth_login_attempts_new (
      id INTEGER PRIMARY KEY,
      key TEXT NOT NULL CHECK (key LIKE 'u:%' OR key LIKE 's:%' OR key LIKE 'ip:%'),
      at TEXT NOT NULL,
      success INTEGER NOT NULL CHECK (success IN (0, 1))
    ) STRICT`);
    db.exec(`INSERT INTO auth_login_attempts_new (id, key, at, success)
      SELECT id, key, at, success FROM auth_login_attempts`);
    db.exec("DROP TABLE auth_login_attempts");
    db.exec("ALTER TABLE auth_login_attempts_new RENAME TO auth_login_attempts");
    db.exec("CREATE INDEX auth_login_attempts_key_at ON auth_login_attempts (key, at)");

    db.exec(`CREATE TABLE auth_lockouts_new (
      key TEXT PRIMARY KEY CHECK (key LIKE 'u:%' OR key LIKE 's:%' OR key LIKE 'ip:%'),
      locked_until TEXT NOT NULL
    ) STRICT`);
    db.exec("INSERT INTO auth_lockouts_new (key, locked_until) SELECT key, locked_until FROM auth_lockouts");
    db.exec("DROP TABLE auth_lockouts");
    db.exec("ALTER TABLE auth_lockouts_new RENAME TO auth_lockouts");
  },
};
