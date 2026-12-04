import { type AreaDto, areaDtoSchema, areaListSchema } from "@nexhub/shared";
import { Plus } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import {
  Button,
  type Column,
  ConfirmDialog,
  Dialog,
  FormErrors,
  Table,
  TextField,
  useToast,
} from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { PageHeader, ProblemAlert, useLoad, useSubmit } from "../common.tsx";

/**
 * Áreas (T081, FR-023b): criar, renomear, desativar/reativar e excluir. Área com itens ou citada
 * por permissão não pode ser excluída: o servidor responde `area_in_use` e a tela sugere desativar.
 */

type Pending = { kind: "rename"; area: AreaDto } | { kind: "delete"; area: AreaDto } | null;

export default function AreasPage() {
  const { api, can } = useSession();
  const toast = useToast();
  const areas = useLoad(useCallback(() => api.get("/areas", areaListSchema), [api]));
  const [name, setName] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const { fields, reference, setFields, problem, busy, run } = useSubmit({ onConflict: areas.reload });

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setFields({ name: "Informe o nome da área." });
      return;
    }
    await run(async () => {
      const area = await api.post("/areas", { name: name.trim() }, areaDtoSchema);
      setName("");
      toast({ title: `Área "${area.name}" criada`, variant: "success" });
      await areas.reload();
    });
  }

  const toggle = (area: AreaDto) =>
    run(async () => {
      await api.patch(`/areas/${area.id}`, { active: !area.active, version: area.version }, areaDtoSchema);
      toast({
        title: area.active ? `Área "${area.name}" desativada` : `Área "${area.name}" reativada`,
        variant: "success",
      });
      await areas.reload();
    });

  async function remove(area: AreaDto) {
    await run(async () => {
      await api.delete(`/areas/${area.id}`);
      toast({ title: `Área "${area.name}" excluída`, variant: "success" });
      await areas.reload();
    });
    setPending(null);
  }

  const columns: Column<AreaDto>[] = [
    { key: "name", header: "Área", rowHeader: true, render: (a) => a.name },
    {
      key: "status",
      header: "Situação",
      render: (a) => (
        <span className={a.active ? "text-green-800" : "text-ink-600"}>
          {a.active ? "Ativa" : "Desativada"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Ações",
      render: (a) => (
        <div className="flex flex-wrap gap-2">
          {can("access.areas", "edit") ? (
            <>
              <Button
                variant="secondary"
                onClick={() => setPending({ kind: "rename", area: a })}
                aria-label={`Renomear ${a.name}`}
              >
                Renomear
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => toggle(a)}
                aria-label={`${a.active ? "Desativar" : "Reativar"} ${a.name}`}
              >
                {a.active ? "Desativar" : "Reativar"}
              </Button>
            </>
          ) : null}
          {can("access.areas", "delete") ? (
            <Button
              variant="ghost"
              onClick={() => setPending({ kind: "delete", area: a })}
              aria-label={`Excluir ${a.name}`}
            >
              Excluir
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Áreas" />
      <p className="max-w-3xl text-ink-700">
        Áreas separam o conteúdo por setor (ex.: RH, Comunicação). Nos perfis, cada permissão pode valer para
        todas as áreas ou só para algumas. Uma área em uso não pode ser excluída: desative-a para tirá-la das
        opções.
      </p>
      {can("access.areas", "create") ? (
        <form onSubmit={create} noValidate className="flex flex-wrap items-end gap-3">
          <TextField
            id="area-name"
            label="Nova área"
            maxLength={80}
            value={name}
            error={fields?.name}
            onChange={(e) => setName(e.target.value)}
            className="w-72"
          />
          <Button type="submit" loading={busy}>
            <Plus aria-hidden="true" className="size-4" />
            Adicionar
          </Button>
        </form>
      ) : null}
      <FormErrors
        errors={pending ? undefined : fields}
        labels={{ name: "Nome" }}
        fieldIds={{ name: "area-name" }}
        reference={reference}
      />
      <ProblemAlert problem={problem ?? areas.problem} />
      <Table
        caption="Áreas cadastradas"
        columns={columns}
        rows={areas.data?.items ?? []}
        rowKey={(a) => a.id}
        busy={areas.busy}
        failed={Boolean(areas.problem)}
        emptyMessage="Nenhuma área cadastrada."
      />

      {pending?.kind === "rename" ? (
        <RenameDialog
          // depois de um conflito a lista recarrega: o diálogo passa a usar a versão atual da área
          area={areas.data?.items.find((a) => a.id === pending.area.id) ?? pending.area}
          onConflict={areas.reload}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await areas.reload();
          }}
        />
      ) : null}
      {pending?.kind === "delete" ? (
        <ConfirmDialog
          title={`Excluir a área ${pending.area.name}?`}
          description="Só é possível excluir uma área sem itens e sem permissões que a citem. Caso contrário, desative-a."
          confirmLabel="Excluir"
          busy={busy}
          onConfirm={() => remove(pending.area)}
          onClose={() => setPending(null)}
        />
      ) : null}
    </section>
  );
}

function RenameDialog({
  area,
  onClose,
  onDone,
  onConflict,
}: {
  area: AreaDto;
  onClose: () => void;
  onDone: () => void;
  /** Outra pessoa alterou a área: recarrega a lista (o nome digitado continua no campo). */
  onConflict: () => void;
}) {
  const { api } = useSession();
  const [name, setName] = useState(area.name);
  const { fields, reference, setFields, problem, busy, run } = useSubmit({ onConflict });

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!name.trim()) {
      setFields({ name: "Informe o nome." });
      return;
    }
    const ok = await run(async () => {
      await api.patch(`/areas/${area.id}`, { name: name.trim(), version: area.version }, areaDtoSchema);
      return true;
    });
    if (ok) onDone();
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Renomear ${area.name}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} onClick={() => submit()}>
            Salvar
          </Button>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormErrors
          errors={fields}
          labels={{ name: "Nome" }}
          fieldIds={{ name: "rename-area" }}
          reference={reference}
        />
        <ProblemAlert problem={problem} />
        <TextField
          id="rename-area"
          label="Nome"
          maxLength={80}
          value={name}
          error={fields?.name}
          onChange={(e) => setName(e.target.value)}
        />
      </form>
    </Dialog>
  );
}
