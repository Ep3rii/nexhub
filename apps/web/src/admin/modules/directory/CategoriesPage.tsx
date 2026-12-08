import {
  type DirectoryCategoryDto,
  type DirectoryKind,
  directoryCategoryCreateSchema,
  directoryCategoryPatchSchema,
  directorySavedSchema,
} from "@nexhub/shared/schemas/directory";
import { Plus } from "lucide-react";
import { type FormEvent, useCallback, useRef, useState } from "react";
import {
  Alert,
  Button,
  type Column,
  ConfirmDialog,
  Dialog,
  FormErrors,
  Table,
  TextField,
  useToast,
} from "../../../ui/index.ts";
import { describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { PageHeader, ProblemAlert, useLoad, useSubmit } from "../common.tsx";
import { ENTRIES, loadCategories, NativeSelect } from "./controls.tsx";
import { explain, issuesByField } from "./errors.ts";
import { MoveButtons, ReorderStatus, rescueFocus, useReorder } from "./reorder.tsx";

/**
 * Categorias do diretório (T134, FR-027): criar, renomear, reordenar dentro do tipo e excluir. Uma
 * categoria com itens não pode ser excluída (`category_in_use`). Categorias não têm situação
 * (ativo/inativo) no modelo de dados.
 */

const ALL = "todos";
const KIND_LABEL: Record<DirectoryKind, string> = { department: "Departamentos", system: "Sistemas" };
const KIND_OPTIONS = [
  { value: "department", label: KIND_LABEL.department },
  { value: "system", label: KIND_LABEL.system },
];

/** Busca sem diferenciar maiúsculas nem acentos. */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

type Pending =
  | { type: "form"; category: DirectoryCategoryDto | null }
  | { type: "delete"; id: number }
  | null;

export default function CategoriesPage() {
  const { api, can } = useSession();
  const toast = useToast();
  const container = useRef<HTMLElement>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState(ALL);
  const [pending, setPending] = useState<Pending>(null);
  const list = useLoad(useCallback(() => loadCategories(api), [api]));
  const { problem, busy, run } = useSubmit();
  const reorder = useReorder({ container, rows: list.data, run, reload: () => list.reload() });

  const all = list.data?.items ?? [];
  const byKind: Record<DirectoryKind, DirectoryCategoryDto[]> = {
    department: all.filter((c) => c.kind === "department"),
    system: all.filter((c) => c.kind === "system"),
  };
  const term = plain(q);
  const rows = [...byKind.department, ...byKind.system].filter(
    (c) => (kind === ALL || c.kind === kind) && plain(c.name).includes(term),
  );
  const canEdit = can(ENTRIES, "edit");
  const canDelete = can(ENTRIES, "delete");
  const canCreate = can(ENTRIES, "create");

  const columns: Column<DirectoryCategoryDto>[] = [
    { key: "name", header: "Categoria", rowHeader: true, render: (c) => c.name },
    { key: "kind", header: "Tipo", render: (c) => KIND_LABEL[c.kind] },
    { key: "count", header: "Itens", render: (c) => c.itemCount },
  ];
  // com busca, o vizinho na tela não é o vizinho na ordem
  if (canEdit && !term)
    columns.push({
      key: "order",
      header: "Ordem",
      render: (c) => (
        <MoveButtons
          item={c}
          first={byKind[c.kind][0] === c}
          last={byKind[c.kind].at(-1) === c}
          onMove={(direction) =>
            reorder.move(c, direction, {
              collection: "categories",
              entity: "category",
              scope: { kind: c.kind },
              loadIds: async () => (await loadCategories(api, c.kind)).items.map((i) => i.id),
            })
          }
        />
      ),
    });
  if (canEdit || canDelete)
    columns.push({
      key: "actions",
      header: "Ações",
      render: (c) => (
        <div className="flex flex-wrap gap-2">
          {canEdit ? (
            <Button
              variant="secondary"
              aria-label={`Renomear ${c.name}`}
              onClick={() => setPending({ type: "form", category: c })}
            >
              Renomear
            </Button>
          ) : null}
          {canDelete ? (
            <Button
              variant="ghost"
              aria-label={`Excluir ${c.name}`}
              onClick={() => {
                setPending({ type: "delete", id: c.id });
                list.reload(); // a contagem de itens do aviso fica atual
              }}
            >
              Excluir
            </Button>
          ) : null}
        </div>
      ),
    });

  const deleting = pending?.type === "delete" ? all.find((c) => c.id === pending.id) : undefined;
  const editing = pending?.type === "form" ? pending.category : null;

  async function remove(c: DirectoryCategoryDto) {
    await run(() =>
      explain("category", async () => {
        try {
          await api.delete(`/directory/categories/${c.id}`, { query: { version: c.version } });
          toast({ title: `Categoria "${c.name}" excluída`, variant: "success" });
        } finally {
          await list.reload();
        }
      }),
    );
    setPending(null);
    rescueFocus(container);
  }

  return (
    <section ref={container} className="flex flex-col gap-4">
      <PageHeader title="Categorias do diretório">
        {canCreate ? (
          <Button onClick={() => setPending({ type: "form", category: null })}>
            <Plus aria-hidden="true" className="size-4" />
            Nova categoria
          </Button>
        ) : null}
      </PageHeader>
      <p className="max-w-3xl text-ink-700">
        Categorias agrupam os departamentos e os sistemas no diretório do site, na ordem desta lista. Cada
        categoria vale só para um tipo.
      </p>
      <search className="flex flex-wrap items-end gap-3">
        <TextField
          id="busca-categorias"
          label="Buscar categoria"
          type="search"
          maxLength={80}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-72"
        />
        <NativeSelect
          id="filtro-tipo"
          label="Tipo"
          value={kind}
          onChange={setKind}
          options={[{ value: ALL, label: "Todos" }, ...KIND_OPTIONS]}
          className="w-52"
        />
      </search>
      {canEdit && term ? <p className="text-sm text-ink-700">Para mudar a ordem, limpe a busca.</p> : null}
      <ProblemAlert problem={problem ?? list.problem} />
      {canEdit ? <ReorderStatus>{reorder.status}</ReorderStatus> : null}
      <p role="status" className="sr-only">
        {list.data && (term || kind !== ALL)
          ? rows.length === 1
            ? "1 resultado."
            : `${rows.length} resultados.`
          : ""}
      </p>
      <Table
        caption="Categorias do diretório"
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        busy={list.busy}
        failed={Boolean(list.problem)}
        emptyMessage={
          all.length > 0
            ? "Nenhuma categoria encontrada com esses filtros."
            : canCreate
              ? "Nenhuma categoria criada ainda. Use “Nova categoria” para criar a primeira."
              : "Nenhuma categoria criada ainda."
        }
      />

      {pending?.type === "form" ? (
        <CategoryDialog
          category={editing}
          initialKind={kind === "system" ? "system" : "department"}
          onStale={list.reload}
          onClose={() => setPending(null)}
          onDone={async (message) => {
            toast({ title: message, variant: "success" });
            setPending(null);
            await list.reload();
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={`Excluir a categoria ${deleting.name}?`}
          description={
            deleting.itemCount > 0
              ? `Esta categoria tem ${deleting.itemCount === 1 ? "1 item" : `${deleting.itemCount} itens`} e não pode ser excluída. Antes, passe os itens para outra categoria ou deixe-os sem categoria.`
              : "Nenhum item usa esta categoria. A exclusão não pode ser desfeita."
          }
          confirmLabel="Excluir"
          busy={busy}
          confirmDisabled={deleting.itemCount > 0 || list.busy}
          onConfirm={() => remove(deleting)}
          onClose={() => setPending(null)}
        />
      ) : null}
    </section>
  );
}

function CategoryDialog({
  category: opened,
  initialKind,
  onClose,
  onDone,
  onStale,
}: {
  category: DirectoryCategoryDto | null;
  initialKind: DirectoryKind;
  onClose: () => void;
  onDone: (message: string) => void;
  /** O servidor recusou (ex.: outra pessoa alterou ou excluiu): a lista atrás do diálogo pode estar velha. */
  onStale: () => void;
}) {
  const { api } = useSession();
  // versão que a pessoa viu: só muda junto com o aviso de conflito, nunca por uma recarga da lista
  const [category, setCategory] = useState(opened);
  const [name, setName] = useState(category?.name ?? "");
  const [kind, setKind] = useState<DirectoryKind>(category?.kind ?? initialKind);
  const [conflict, setConflict] = useState(false);
  const { fields, reference, setFields, problem, setProblem, busy, run } = useSubmit({
    conflictProblem: false,
    onConflict: () => void refresh(),
  });

  /** O aviso cita o nome gravado agora: só aparece depois de lê-lo. */
  async function refresh() {
    if (!category) return;
    setConflict(false);
    try {
      const latest = (await loadCategories(api, category.kind)).items.find((c) => c.id === category.id);
      if (!latest) {
        setProblem({ message: "Esta categoria foi excluída por outra pessoa.", reference: undefined });
        return;
      }
      setCategory(latest);
      setConflict(true);
    } catch (err) {
      setProblem(describeError(err));
    }
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const parsed = category
      ? directoryCategoryPatchSchema.safeParse({ name, version: category.version })
      : directoryCategoryCreateSchema.safeParse({ kind, name });
    if (!parsed.success) {
      setFields(issuesByField(parsed.error.issues));
      return;
    }
    const saved = await run(() =>
      explain("category", () =>
        category
          ? api.patch(`/directory/categories/${category.id}`, parsed.data, directorySavedSchema)
          : api.post("/directory/categories", parsed.data, directorySavedSchema),
      ),
    );
    if (!saved) onStale();
    else onDone(`Categoria "${parsed.data.name}" ${category ? "renomeada" : "criada"}`);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={category ? "Renomear categoria" : "Nova categoria"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} onClick={() => submit()}>
            {category ? "Salvar" : "Criar categoria"}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormErrors
          errors={fields}
          labels={{ name: "Nome", kind: "Tipo" }}
          fieldIds={{ name: "categoria-nome", kind: "categoria-tipo" }}
          reference={reference}
        />
        <ProblemAlert problem={problem} />
        {conflict && category ? (
          <Alert variant="warning">
            Outra pessoa alterou esta categoria enquanto você editava. O nome gravado agora é{" "}
            {`“${category.name}”`}. O que você digitou continua no campo: confira e salve de novo.
          </Alert>
        ) : null}
        {category ? null : (
          <NativeSelect
            id="categoria-tipo"
            label="Tipo"
            hint="Não pode ser trocado depois."
            error={fields?.kind}
            value={kind}
            options={KIND_OPTIONS}
            onChange={(v) => setKind(v === "system" ? "system" : "department")}
          />
        )}
        <TextField
          id="categoria-nome"
          label="Nome"
          required
          maxLength={80}
          value={name}
          error={fields?.name}
          onChange={(e) => setName(e.target.value)}
        />
      </form>
    </Dialog>
  );
}
