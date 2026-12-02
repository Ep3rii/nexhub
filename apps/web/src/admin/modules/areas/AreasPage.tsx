import { type AreaDto, areaDtoSchema, areaListSchema } from "@mi/shared";
import { Plus } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { Button, type Column, Dialog, FormErrors, Table, TextField, useToast } from "../../../ui/index.ts";
import { ApiError, describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { PageHeader, type Problem, ProblemAlert, useLoad } from "../common.tsx";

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
  const [fields, setFields] = useState<Record<string, string> | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>(null);

  function fail(err: unknown) {
    if (err instanceof ApiError && err.fields) setFields(err.fields);
    else setProblem(describeError(err));
    if (err instanceof ApiError && err.reason === "version_mismatch") areas.reload();
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setFields({ name: "Informe o nome da área." });
      return;
    }
    setBusy(true);
    setFields(undefined);
    setProblem(null);
    try {
      const area = await api.post("/areas", { name: name.trim() }, areaDtoSchema);
      setName("");
      toast({ title: `Área "${area.name}" criada`, variant: "success" });
      await areas.reload();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(area: AreaDto) {
    setProblem(null);
    try {
      await api.patch(`/areas/${area.id}`, { active: !area.active, version: area.version }, areaDtoSchema);
      toast({
        title: area.active ? `Área "${area.name}" desativada` : `Área "${area.name}" reativada`,
        variant: "success",
      });
      await areas.reload();
    } catch (err) {
      fail(err);
    }
  }

  const columns: Column<AreaDto>[] = [
    { key: "name", header: "Área", rowHeader: true, render: (a) => a.name },
    {
      key: "status",
      header: "Situação",
      render: (a) => (
        <span className={a.active ? "text-green-800" : "text-slate-600"}>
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
      <p className="max-w-3xl text-slate-700">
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
      <FormErrors errors={pending ? undefined : fields} labels={{ name: "Nome" }} />
      <ProblemAlert problem={problem ?? areas.problem} />
      <Table
        caption="Áreas cadastradas"
        columns={columns}
        rows={areas.data?.items ?? []}
        rowKey={(a) => a.id}
        busy={areas.busy}
        emptyMessage="Nenhuma área cadastrada."
      />

      {pending?.kind === "rename" ? (
        <RenameDialog
          area={pending.area}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await areas.reload();
          }}
        />
      ) : null}
      {pending?.kind === "delete" ? (
        <Dialog
          open
          role="alertdialog"
          onClose={() => setPending(null)}
          title={`Excluir a área ${pending.area.name}?`}
          description="Só é possível excluir uma área sem itens e sem permissões que a citem. Caso contrário, desative-a."
          footer={
            <>
              <Button variant="secondary" onClick={() => setPending(null)}>
                Cancelar
              </Button>
              <Button
                variant="danger"
                loading={busy}
                onClick={async () => {
                  const area = pending.area;
                  setBusy(true);
                  setProblem(null);
                  try {
                    await api.delete(`/areas/${area.id}`);
                    toast({ title: `Área "${area.name}" excluída`, variant: "success" });
                    await areas.reload();
                  } catch (err) {
                    fail(err);
                  } finally {
                    setBusy(false);
                    setPending(null);
                  }
                }}
              >
                Excluir
              </Button>
            </>
          }
        />
      ) : null}
    </section>
  );
}

function RenameDialog({ area, onClose, onDone }: { area: AreaDto; onClose: () => void; onDone: () => void }) {
  const { api } = useSession();
  const [name, setName] = useState(area.name);
  const [error, setError] = useState<string | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!name.trim()) {
      setError("Informe o nome.");
      return;
    }
    setBusy(true);
    try {
      await api.patch(`/areas/${area.id}`, { name: name.trim(), version: area.version }, areaDtoSchema);
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.fields?.name) setError(err.fields.name);
      else setProblem(describeError(err));
      setBusy(false);
    }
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
      <form onSubmit={submit} noValidate>
        <ProblemAlert problem={problem} />
        <TextField
          id="rename-area"
          label="Nome"
          maxLength={80}
          value={name}
          error={error}
          onChange={(e) => setName(e.target.value)}
        />
      </form>
    </Dialog>
  );
}
