import type { Migration } from "../../../core/db/migrator.ts";

/**
 * Perfis iniciais (FR-029). Sem permissões aqui: os alcances de Editor e Autor vêm dos
 * `defaultGrants` de cada recurso, aplicados pela sincronização de recursos no boot (T032a).
 */
export const m002: Migration = {
  version: 2,
  up(db) {
    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO access_roles (name, description, is_system, seed_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    insert.run("Administrador", "Acesso total ao sistema. Não pode ser alterado.", 1, null, now, now);
    insert.run("Editor", "Gerencia o conteúdo de todos os autores.", 0, "editor", now, now);
    insert.run("Autor", "Cria e mantém o próprio conteúdo.", 0, "author", now, now);
  },
};
