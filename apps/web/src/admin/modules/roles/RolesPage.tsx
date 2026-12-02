import { type RoleSummary, roleDetailSchema, roleListSchema } from "@mi/shared";
import { Plus } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { navigate } from "../../../router/index.ts";
import { Button, type Column, Dialog, FormErrors, Table, TextField } from "../../../ui/index.ts";
import { ApiError, describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { linkClass, PageHeader, type Problem, ProblemAlert, useLoad } from "../common.tsx";

/** Lista de perfis com a quantidade de usuários e criação de perfil novo (T080). */

export default function RolesPage() {
  const { api, can } = useSession();
  const roles = useLoad(useCallback(() => api.get("/roles", roleListSchema), [api]));
  const [creating, setCreating] = useState(false);

  const columns: Column<RoleSummary>[] = [
    {
      key: "name",
      header: "Perfil",
      rowHeader: true,
      render: (r) => (
        <a className={linkClass()} href={`#/admin/perfis/${r.id}`}>
          {r.name}
        </a>
      ),
    },
    { key: "description", header: "Descrição", render: (r) => r.description || "—" },
    { key: "users", header: "Usuários", render: (r) => r.userCount, className: "text-right" },
    { key: "kind", header: "Tipo", render: (r) => (r.isSystem ? "Fixo (acesso total)" : "Personalizado") },
  ];

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Perfis e permissões">
        {can("access.roles", "create") ? (
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-4" />
            Novo perfil
          </Button>
        ) : null}
      </PageHeader>
      <ProblemAlert problem={roles.problem} />
      <Table
        caption="Perfis"
        columns={columns}
        rows={roles.data?.items ?? []}
        rowKey={(r) => r.id}
        busy={roles.busy}
        emptyMessage="Nenhum perfil."
      />
      {creating ? <NewRoleDialog onClose={() => setCreating(false)} /> : null}
    </section>
  );
}

function NewRoleDialog({ onClose }: { onClose: () => void }) {
  const { api } = useSession();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [fields, setFields] = useState<Record<string, string> | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!name.trim()) {
      setFields({ name: "Informe o nome." });
      return;
    }
    setBusy(true);
    try {
      const role = await api.post(
        "/roles",
        { name: name.trim(), description: description.trim() },
        roleDetailSchema,
      );
      navigate(`/admin/perfis/${role.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.fields) setFields(err.fields);
      else setProblem(describeError(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Novo perfil"
      description="Depois de criar, marque na matriz o que o perfil pode fazer. Ele começa sem nenhuma permissão."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} onClick={() => submit()}>
            Criar e editar permissões
          </Button>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormErrors errors={fields} labels={{ name: "Nome", description: "Descrição" }} />
        <ProblemAlert problem={problem} />
        <TextField
          id="role-name"
          label="Nome"
          required
          maxLength={60}
          value={name}
          error={fields?.name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          id="role-description"
          label="Descrição"
          hint="Opcional, até 300 caracteres."
          maxLength={300}
          value={description}
          error={fields?.description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </form>
    </Dialog>
  );
}
