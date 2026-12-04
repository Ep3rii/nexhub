import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { Action, Grant, ResourceDefinition, Scope, SeedKey } from "@nexhub/shared";
import { transaction } from "../../core/db/connection.ts";

// Repositórios de usuários e perfis (T032). Só consultas parametrizadas.

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  email: string | null;
  role_id: number;
  status: "active" | "disabled";
  password_hash: string;
  must_change_password: 0 | 1;
  password_changed_at: string;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface RoleRow {
  id: number;
  name: string;
  description: string;
  is_system: 0 | 1;
  seed_key: SeedKey | null;
  version: number;
}

export interface NewUser {
  username: string;
  displayName: string;
  email: string | null;
  roleId: number;
  passwordHash: string;
  mustChangePassword: boolean;
}

export interface AreaRow {
  id: number;
  name: string;
  active: 0 | 1;
  version: number;
}

export interface UserWithRoleRow extends UserRow {
  role_name: string;
  role_is_system: 0 | 1;
}

export interface UserFilter {
  q?: string | undefined;
  status?: "active" | "disabled" | undefined;
  roleId?: number | undefined;
  limit: number;
  offset: number;
}

export interface UserChanges {
  displayName?: string;
  email?: string | null;
  roleId?: number;
  status?: "active" | "disabled";
}

export interface PermissionRow {
  resource: string;
  action: Action;
  scope: Scope;
  allAreas: boolean;
  areaIds: number[];
}

/** Busca por trecho: escapa os curingas do LIKE (`!` é o caractere de escape). */
function likePattern(q: string): string {
  return `%${q.replace(/[!%_]/g, (m) => `!${m}`)}%`;
}

/**
 * `cached`: consultas preparadas reaproveitadas (`DbHandle.prepare`) para as leituras de toda
 * requisição (usuário, perfil, permissões); sem ele, prepara a cada chamada.
 */
export function createRepo(
  db: () => DatabaseSync,
  cached: (sql: string) => StatementSync = (sql) => db().prepare(sql),
) {
  return {
    // ---------------------------------------------------------------- usuários (US3)

    listUsers(f: UserFilter): { rows: UserWithRoleRow[]; total: number } {
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (f.q) {
        where.push(
          "(u.username LIKE ? ESCAPE '!' OR u.display_name LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!')",
        );
        const like = likePattern(f.q);
        params.push(like, like, like);
      }
      if (f.status) {
        where.push("u.status = ?");
        params.push(f.status);
      }
      if (f.roleId) {
        where.push("u.role_id = ?");
        params.push(f.roleId);
      }
      const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
      const total = (
        db()
          .prepare(`SELECT count(*) AS n FROM access_users u ${clause}`)
          .get(...params) as { n: number }
      ).n;
      const rows = db()
        .prepare(
          `SELECT u.*, r.name AS role_name, r.is_system AS role_is_system
           FROM access_users u JOIN access_roles r ON r.id = u.role_id
           ${clause} ORDER BY u.display_name COLLATE NOCASE, u.id LIMIT ? OFFSET ?`,
        )
        .all(...params, f.limit, f.offset) as unknown as UserWithRoleRow[];
      return { rows, total };
    },

    userWithRole(id: number): UserWithRoleRow | undefined {
      return db()
        .prepare(
          `SELECT u.*, r.name AS role_name, r.is_system AS role_is_system
           FROM access_users u JOIN access_roles r ON r.id = u.role_id WHERE u.id = ?`,
        )
        .get(id) as UserWithRoleRow | undefined;
    },

    /** Grava as mudanças se a versão bater; `false` = versão divergente. */
    updateUser(id: number, ch: UserChanges, version: number, now: string): boolean {
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      if (ch.displayName !== undefined) {
        sets.push("display_name = ?");
        params.push(ch.displayName);
      }
      if (ch.email !== undefined) {
        sets.push("email = ?");
        params.push(ch.email);
      }
      if (ch.roleId !== undefined) {
        sets.push("role_id = ?");
        params.push(ch.roleId);
      }
      if (ch.status !== undefined) {
        sets.push("status = ?");
        params.push(ch.status);
      }
      sets.push("updated_at = ?", "version = version + 1");
      params.push(now);
      const res = db()
        .prepare(`UPDATE access_users SET ${sets.join(", ")} WHERE id = ? AND version = ?`)
        .run(...params, id, version);
      return res.changes === 1;
    },

    deleteUser(id: number): void {
      db().prepare("DELETE FROM access_users WHERE id = ?").run(id);
    },

    // ---------------------------------------------------------------- perfis (US3)

    listRoles(): (RoleRow & { user_count: number })[] {
      return db()
        .prepare(
          `SELECT r.id, r.name, r.description, r.is_system, r.seed_key, r.version,
             (SELECT count(*) FROM access_users u WHERE u.role_id = r.id) AS user_count
           FROM access_roles r ORDER BY r.is_system DESC, r.name COLLATE NOCASE`,
        )
        .all() as unknown as (RoleRow & { user_count: number })[];
    },

    countUsersInRole(roleId: number): number {
      return (
        db().prepare("SELECT count(*) AS n FROM access_users WHERE role_id = ?").get(roleId) as { n: number }
      ).n;
    },

    insertRole(name: string, description: string, now: string): number {
      const res = db()
        .prepare("INSERT INTO access_roles (name, description, created_at, updated_at) VALUES (?, ?, ?, ?)")
        .run(name, description, now, now);
      return Number(res.lastInsertRowid);
    },

    /** Nome, descrição e matriz numa transação; `false` = versão divergente (nada gravado). */
    replaceRole(
      id: number,
      meta: { name: string; description: string },
      permissions: PermissionRow[],
      version: number,
      now: string,
    ): boolean {
      const conn = db();
      return transaction(conn, () => {
        const res = conn
          .prepare(
            "UPDATE access_roles SET name = ?, description = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ? AND is_system = 0",
          )
          .run(meta.name, meta.description, now, id, version);
        if (res.changes !== 1) return false;
        conn.prepare("DELETE FROM access_role_permissions WHERE role_id = ?").run(id);
        const insert = conn.prepare(
          "INSERT INTO access_role_permissions (role_id, resource, action, scope, all_areas) VALUES (?, ?, ?, ?, ?)",
        );
        const insertArea = conn.prepare(
          "INSERT INTO access_role_permission_areas (role_id, resource, action, area_id) VALUES (?, ?, ?, ?)",
        );
        for (const p of permissions) {
          insert.run(id, p.resource, p.action, p.scope, p.allAreas ? 1 : 0);
          if (!p.allAreas) for (const areaId of p.areaIds) insertArea.run(id, p.resource, p.action, areaId);
        }
        return true;
      });
    },

    deleteRole(id: number): void {
      db().prepare("DELETE FROM access_roles WHERE id = ? AND is_system = 0").run(id);
    },

    // ---------------------------------------------------------------- áreas (US3)

    listAreas(): AreaRow[] {
      return db()
        .prepare("SELECT id, name, active, version FROM access_areas ORDER BY name COLLATE NOCASE")
        .all() as unknown as AreaRow[];
    },

    areaById(id: number): AreaRow | undefined {
      return db().prepare("SELECT id, name, active, version FROM access_areas WHERE id = ?").get(id) as
        | AreaRow
        | undefined;
    },

    existingAreaIds(ids: number[]): Set<number> {
      if (ids.length === 0) return new Set();
      const rows = db()
        .prepare(`SELECT id FROM access_areas WHERE id IN (${ids.map(() => "?").join(", ")})`)
        .all(...ids) as { id: number }[];
      return new Set(rows.map((r) => r.id));
    },

    insertArea(name: string, now: string): number {
      const res = db()
        .prepare("INSERT INTO access_areas (name, created_at, updated_at) VALUES (?, ?, ?)")
        .run(name, now, now);
      return Number(res.lastInsertRowid);
    },

    updateArea(id: number, ch: { name?: string; active?: boolean }, version: number, now: string): boolean {
      const sets: string[] = [];
      const params: (string | number)[] = [];
      if (ch.name !== undefined) {
        sets.push("name = ?");
        params.push(ch.name);
      }
      if (ch.active !== undefined) {
        sets.push("active = ?");
        params.push(ch.active ? 1 : 0);
      }
      sets.push("updated_at = ?", "version = version + 1");
      params.push(now);
      const res = db()
        .prepare(`UPDATE access_areas SET ${sets.join(", ")} WHERE id = ? AND version = ?`)
        .run(...params, id, version);
      return res.changes === 1;
    },

    /** Permissões que citam a área (impedem a exclusão, FR-023b). */
    permissionsReferencingArea(areaId: number): number {
      return (
        db()
          .prepare("SELECT count(*) AS n FROM access_role_permission_areas WHERE area_id = ?")
          .get(areaId) as { n: number }
      ).n;
    },

    deleteArea(id: number): void {
      db().prepare("DELETE FROM access_areas WHERE id = ?").run(id);
    },

    // ---------------------------------------------------------------- base (T032)

    userById(id: number): UserRow | undefined {
      return cached("SELECT * FROM access_users WHERE id = ?").get(id) as UserRow | undefined;
    },

    userByUsername(username: string): UserRow | undefined {
      return db().prepare("SELECT * FROM access_users WHERE username = ?").get(username) as
        | UserRow
        | undefined;
    },

    insertUser(u: NewUser, now: string): number {
      const res = db()
        .prepare(
          `INSERT INTO access_users (username, display_name, email, role_id, status, password_hash,
             must_change_password, password_changed_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
        )
        .run(
          u.username,
          u.displayName,
          u.email,
          u.roleId,
          u.passwordHash,
          u.mustChangePassword ? 1 : 0,
          now,
          now,
          now,
        );
      return Number(res.lastInsertRowid);
    },

    updatePassword(id: number, hash: string, mustChange: boolean, now: string): boolean {
      const res = db()
        .prepare(
          `UPDATE access_users SET password_hash = ?, must_change_password = ?, password_changed_at = ?,
             updated_at = ?, version = version + 1 WHERE id = ?`,
        )
        .run(hash, mustChange ? 1 : 0, now, now, id);
      return res.changes === 1;
    },

    recordLogin(id: number, now: string): void {
      db().prepare("UPDATE access_users SET last_login_at = ? WHERE id = ?").run(now, id);
    },

    roleById(id: number): RoleRow | undefined {
      return cached(
        "SELECT id, name, description, is_system, seed_key, version FROM access_roles WHERE id = ?",
      ).get(id) as RoleRow | undefined;
    },

    /** Administradores ativos (perfil de sistema), base da invariante FR-027. */
    countActiveAdmins(): number {
      const row = db()
        .prepare(
          `SELECT count(*) AS n FROM access_users u JOIN access_roles r ON r.id = u.role_id
           WHERE r.is_system = 1 AND u.status = 'active'`,
        )
        .get() as { n: number };
      return row.n;
    },

    systemRoleId(): number {
      const row = db().prepare("SELECT id FROM access_roles WHERE is_system = 1").get() as
        | { id: number }
        | undefined;
      if (!row) throw new Error("Perfil Administrador ausente");
      return row.id;
    },

    /** Concessões efetivas de um perfil, com `all_areas` e a lista de áreas (FR-023a). */
    grantsForRole(roleId: number): Grant[] {
      const perms = cached(
        "SELECT resource, action, scope, all_areas FROM access_role_permissions WHERE role_id = ? ORDER BY resource, action",
      ).all(roleId) as { resource: string; action: Action; scope: Scope; all_areas: 0 | 1 }[];
      const areas = cached(
        "SELECT resource, action, area_id FROM access_role_permission_areas WHERE role_id = ? ORDER BY area_id",
      ).all(roleId) as { resource: string; action: Action; area_id: number }[];
      return perms.map((p) => ({
        resource: p.resource,
        action: p.action,
        scope: p.scope,
        allAreas: p.all_areas === 1,
        areaIds:
          p.all_areas === 1
            ? []
            : areas.filter((a) => a.resource === p.resource && a.action === p.action).map((a) => a.area_id),
      }));
    },

    /**
     * Sincronização de recursos no boot (FR-024/029): recurso ainda não visto é registrado e
     * seus `defaultGrants` aplicados uma única vez aos perfis de exemplo. Recursos já
     * conhecidos nunca são alterados; perfis personalizados ficam sem linha (= `none`).
     */
    syncResources(resources: ResourceDefinition[], now: string): string[] {
      const conn = db();
      return transaction(conn, () => {
        const known = conn.prepare("SELECT 1 FROM access_known_resources WHERE resource = ?");
        const markKnown = conn.prepare(
          "INSERT INTO access_known_resources (resource, first_seen_at) VALUES (?, ?)",
        );
        const roleBySeed = conn.prepare("SELECT id FROM access_roles WHERE seed_key = ?");
        const grant = conn.prepare(
          `INSERT OR IGNORE INTO access_role_permissions (role_id, resource, action, scope, all_areas)
           VALUES (?, ?, ?, ?, 1)`,
        );
        const added: string[] = [];
        for (const r of resources) {
          if (known.get(r.id)) continue;
          markKnown.run(r.id, now);
          added.push(r.id);
          if (r.adminOnly || !r.defaultGrants) continue;
          for (const [seedKey, grants] of Object.entries(r.defaultGrants)) {
            const role = roleBySeed.get(seedKey) as { id: number } | undefined;
            if (!role) continue; // perfil de exemplo excluído pelo admin
            for (const g of grants ?? []) {
              if (!r.actions.includes(g.action)) {
                throw new Error(`defaultGrants de ${r.id}: ação ${g.action} não declarada`);
              }
              if (g.scope === "own" && (!r.ownable || g.action === "create")) {
                throw new Error(`defaultGrants de ${r.id}: alcance "own" inválido para ${g.action}`);
              }
              if (g.scope !== "none") grant.run(role.id, r.id, g.action, g.scope);
            }
          }
        }
        return added;
      });
    },
  };
}

export type AccessRepo = ReturnType<typeof createRepo>;
