import type { DatabaseSync } from "node:sqlite";
import type { Action, Grant, ResourceDefinition, Scope, SeedKey } from "@mi/shared";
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

export function createRepo(db: () => DatabaseSync) {
  return {
    userById(id: number): UserRow | undefined {
      return db().prepare("SELECT * FROM access_users WHERE id = ?").get(id) as UserRow | undefined;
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
      return db()
        .prepare("SELECT id, name, description, is_system, seed_key, version FROM access_roles WHERE id = ?")
        .get(id) as RoleRow | undefined;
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
      const perms = db()
        .prepare(
          "SELECT resource, action, scope, all_areas FROM access_role_permissions WHERE role_id = ? ORDER BY resource, action",
        )
        .all(roleId) as { resource: string; action: Action; scope: Scope; all_areas: 0 | 1 }[];
      const areas = db()
        .prepare(
          "SELECT resource, action, area_id FROM access_role_permission_areas WHERE role_id = ? ORDER BY area_id",
        )
        .all(roleId) as { resource: string; action: Action; area_id: number }[];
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
