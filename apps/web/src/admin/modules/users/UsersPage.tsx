import { roleOptionsSchema, type UserDto, userPageSchema } from "@nexhub/shared";
import { Plus, Search } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { navigate } from "../../../router/index.ts";
import { Button, type Column, Select, Table, TextField } from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { formatDateTime, linkClass, PageHeader, ProblemAlert, useLoad } from "../common.tsx";

/** Lista de usuários com busca, filtros e paginação (T079). */

const PAGE_SIZE = 25;
const ALL = "todos";

export const STATUS_LABEL: Record<UserDto["status"], string> = { active: "Ativo", disabled: "Desativado" };

export default function UsersPage() {
  const { api, can } = useSession();
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(ALL);
  const [roleId, setRoleId] = useState(ALL);
  const [page, setPage] = useState(1);

  const users = useLoad(
    useCallback(
      () =>
        api.get("/users", userPageSchema, {
          query: {
            q,
            page,
            pageSize: PAGE_SIZE,
            status: status === ALL ? null : status,
            roleId: roleId === ALL ? null : roleId,
          },
        }),
      [api, q, page, status, roleId],
    ),
  );
  const roles = useLoad(useCallback(() => api.get("/users/role-options", roleOptionsSchema), [api]));

  function search(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setQ(typed.trim());
  }

  const columns: Column<UserDto>[] = [
    {
      key: "name",
      header: "Nome",
      rowHeader: true,
      render: (u) => (
        <a className={linkClass()} href={`#/admin/usuarios/${u.id}`}>
          {u.displayName}
        </a>
      ),
    },
    { key: "username", header: "Usuário", render: (u) => u.username },
    { key: "role", header: "Perfil", render: (u) => u.role.name },
    {
      key: "status",
      header: "Situação",
      render: (u) => (
        <span className={u.status === "active" ? "text-green-800" : "text-ink-600"}>
          {STATUS_LABEL[u.status]}
        </span>
      ),
    },
    { key: "lastLogin", header: "Último acesso", render: (u) => formatDateTime(u.lastLoginAt) },
  ];

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Usuários">
        {can("access.users", "create") ? (
          <Button onClick={() => navigate("/admin/usuarios/novo")}>
            <Plus aria-hidden="true" className="size-4" />
            Novo usuário
          </Button>
        ) : null}
      </PageHeader>

      <search>
        <form onSubmit={search} className="flex flex-wrap items-end gap-3">
          <TextField
            id="busca-usuarios"
            label="Buscar por nome, usuário ou e-mail"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="w-72"
          />
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" className="size-4" />
            Buscar
          </Button>
          <Select
            id="filtro-situacao"
            label="Situação"
            value={status}
            onValueChange={(v) => {
              setPage(1);
              setStatus(v);
            }}
            options={[
              { value: ALL, label: "Todas" },
              { value: "active", label: "Ativos" },
              { value: "disabled", label: "Desativados" },
            ]}
            className="w-44"
          />
          <Select
            id="filtro-perfil"
            label="Perfil"
            value={roleId}
            onValueChange={(v) => {
              setPage(1);
              setRoleId(v);
            }}
            options={[
              { value: ALL, label: "Todos" },
              ...(roles.data?.items ?? []).map((r) => ({ value: String(r.id), label: r.name })),
            ]}
            className="w-52"
          />
        </form>
      </search>

      <ProblemAlert problem={users.problem} />
      <Table
        caption="Usuários cadastrados"
        columns={columns}
        rows={users.data?.items ?? []}
        rowKey={(u) => u.id}
        busy={users.busy}
        failed={Boolean(users.problem)}
        emptyMessage={
          q || status !== ALL || roleId !== ALL
            ? "Nenhum usuário encontrado com esses filtros."
            : "Nenhum usuário cadastrado."
        }
        pagination={
          users.data
            ? {
                page: users.data.page,
                pageSize: users.data.pageSize,
                total: users.data.total,
                onPageChange: setPage,
              }
            : undefined
        }
      />
    </section>
  );
}
