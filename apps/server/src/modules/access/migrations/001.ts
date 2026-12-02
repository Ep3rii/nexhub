import type { Migration } from "../../../core/db/migrator.ts";

// data-model.md, módulo `access`.
export const m001: Migration = {
  version: 1,
  up(db) {
    db.exec(`CREATE TABLE access_areas (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 80),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT`);

    db.exec(`CREATE TABLE access_roles (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 60),
      description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 300),
      is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
      seed_key TEXT UNIQUE CHECK (seed_key IN ('editor', 'author')),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT`);
    // Um único perfil de sistema (Administrador), imutável e não excluível (FR-022).
    db.exec("CREATE UNIQUE INDEX access_roles_single_system ON access_roles (is_system) WHERE is_system = 1");
    db.exec(`CREATE TRIGGER access_roles_system_no_delete BEFORE DELETE ON access_roles WHEN OLD.is_system = 1
      BEGIN SELECT RAISE(ABORT, 'O perfil Administrador não pode ser excluído'); END`);
    db.exec(`CREATE TRIGGER access_roles_system_immutable BEFORE UPDATE ON access_roles
      WHEN OLD.is_system = 1 OR NEW.is_system = 1
      BEGIN SELECT RAISE(ABORT, 'O perfil Administrador não pode ser alterado'); END`);

    db.exec(`CREATE TABLE access_known_resources (
      resource TEXT PRIMARY KEY,
      first_seen_at TEXT NOT NULL
    ) STRICT`);

    db.exec(`CREATE TABLE access_role_permissions (
      role_id INTEGER NOT NULL REFERENCES access_roles (id) ON DELETE CASCADE,
      resource TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('view', 'create', 'edit', 'delete', 'publish')),
      scope TEXT NOT NULL CHECK (scope IN ('none', 'own', 'all')),
      all_areas INTEGER NOT NULL DEFAULT 1 CHECK (all_areas IN (0, 1)),
      PRIMARY KEY (role_id, resource, action),
      CHECK (action <> 'create' OR scope <> 'own')
    ) STRICT, WITHOUT ROWID`);

    db.exec(`CREATE TABLE access_role_permission_areas (
      role_id INTEGER NOT NULL,
      resource TEXT NOT NULL,
      action TEXT NOT NULL,
      area_id INTEGER NOT NULL REFERENCES access_areas (id) ON DELETE RESTRICT,
      PRIMARY KEY (role_id, resource, action, area_id),
      FOREIGN KEY (role_id, resource, action)
        REFERENCES access_role_permissions (role_id, resource, action) ON DELETE CASCADE
    ) STRICT, WITHOUT ROWID`);
    db.exec("CREATE INDEX access_role_permission_areas_area ON access_role_permission_areas (area_id)");

    db.exec(`CREATE TABLE access_users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE
        CHECK (length(username) BETWEEN 3 AND 40 AND username NOT GLOB '*[^a-z0-9._-]*'),
      display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
      email TEXT CHECK (email IS NULL OR email LIKE '%_@_%'),
      role_id INTEGER NOT NULL REFERENCES access_roles (id) ON DELETE RESTRICT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
      password_hash TEXT NOT NULL CHECK (password_hash LIKE 'scrypt$%'),
      must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
      password_changed_at TEXT NOT NULL,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
    ) STRICT`);
    db.exec("CREATE INDEX access_users_role ON access_users (role_id)");
  },
};
