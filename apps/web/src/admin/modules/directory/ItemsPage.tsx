import { type DirectoryKind, directorySavedSchema } from "@nexhub/shared/schemas/directory";
import { Plus, Search } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { navigate } from "../../../router/index.ts";
import { Button, type Column, ConfirmDialog, Table, TextField, useToast } from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { linkClass, PageHeader, ProblemAlert, useLoad, useSubmit } from "../common.tsx";
import { ENTRIES, NativeSelect, useCategories } from "./controls.tsx";
import { explain } from "./errors.ts";
import { MoveButtons, ReorderStatus, rescueFocus, useReorder } from "./reorder.tsx";

/**
 * Lista de departamentos ou de sistemas (T134, FR-027): busca, filtros de categoria e situação,
 * ativar/desativar, excluir com aviso de vínculos e reordenar. A ordem vale dentro de cada
 * categoria, então os botões subir/descer aparecem com uma categoria escolhida e sem outros filtros.
 */

const PAGE_SIZE = 25;
const ALL = "todas";
/** `categoryId=none`: só os itens sem categoria (schemas/directory.ts). */
const NONE = "none";

interface Item {
  id: number;
  name: string;
  active: boolean;
  version: number;
  category: { id: number; name: string } | null;
}

interface ItemPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ItemsConfig<T extends Item> {
  kind: DirectoryKind;
  collection: "departments" | "systems";
  /** Rota da lista; `/novo` e `/:id` são os formulários. */
  path: string;
  title: string;
  /** Nomes em minúsculas, no masculino: "departamento" e "departamentos". */
  one: string;
  many: string;
  intro: string;
  searchLabel: string;
  itemSchema: { parse(value: unknown): T };
  pageSchema: { parse(value: unknown): ItemPage<T> };
  columns: Column<T>[];
  /** O que acontece com os vínculos se o item for excluído. */
  deleteWarning: (item: T) => string;
}

export function ItemsPage<T extends Item>({ config }: { config: ItemsConfig<T> }) {
  const { collection, kind, one, many, path, pageSchema } = config;
  const { api, can } = useSession();
  const toast = useToast();
  const container = useRef<HTMLElement>(null);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState(ALL);
  const [active, setActive] = useState(ALL);
  const [page, setPage] = useState(1);
  const [deleting, setDeleting] = useState<T | null>(null);

  const categories = useCategories(kind);
  const fetchPage = useCallback(
    (query: Record<string, string | number | null>) =>
      api.get(`/directory/${collection}`, pageSchema, { query }),
    [api, collection, pageSchema],
  );
  const list = useLoad(
    useCallback(
      () =>
        fetchPage({
          q,
          categoryId: category === ALL ? null : category,
          active: active === ALL ? null : active,
          page,
          pageSize: PAGE_SIZE,
        }),
      [fetchPage, q, category, active, page],
    ),
  );
  const { problem, busy, run } = useSubmit();

  // a última linha da última página saiu (excluída ou fora do filtro): volta uma página
  const data = list.data;
  useEffect(() => {
    if (data && data.items.length === 0 && data.page > 1) setPage(data.page - 1);
  }, [data]);

  const reorder = useReorder({
    container,
    rows: data,
    run,
    reload: async (index) => {
      const target = index === undefined ? page : Math.floor(index / PAGE_SIZE) + 1;
      if (target === page) await list.reload();
      else setPage(target);
    },
  });

  function search(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setQ(typed.trim());
  }

  const toggle = (item: T) =>
    run(() =>
      explain(kind, async () => {
        try {
          await api.patch(
            `/directory/${collection}/${item.id}`,
            { active: !item.active, version: item.version },
            directorySavedSchema,
          );
          toast({ title: `"${item.name}" ${item.active ? "desativado" : "ativado"}`, variant: "success" });
        } finally {
          // também na recusa: outra pessoa pode ter alterado ou excluído o item
          await list.reload();
          rescueFocus(container);
        }
      }),
    );

  async function remove(item: T) {
    await run(() =>
      explain(kind, async () => {
        try {
          await api.delete(`/directory/${collection}/${item.id}`, { query: { version: item.version } });
          toast({ title: `"${item.name}" excluído`, variant: "success" });
        } finally {
          await list.reload();
        }
      }),
    );
    setDeleting(null);
    rescueFocus(container);
  }

  /** Todos os ids da categoria escolhida (ativos e inativos), na ordem atual. */
  async function loadIds(): Promise<number[]> {
    const ids: number[] = [];
    for (let n = 1; ; n++) {
      const part = await fetchPage({ categoryId: category, page: n, pageSize: 100 });
      ids.push(...part.items.map((i) => i.id));
      if (part.items.length === 0 || ids.length >= part.total) return ids;
    }
  }

  const canEdit = can(ENTRIES, "edit");
  const canDelete = can(ENTRIES, "delete");
  const canCreate = can(ENTRIES, "create");
  const filtered = Boolean(q) || category !== ALL || active !== ALL;
  const sortable = canEdit && category !== ALL && !q && active === ALL;
  const rows = data?.items ?? [];
  const position = (item: T) => ((data?.page ?? 1) - 1) * PAGE_SIZE + rows.indexOf(item);

  const columns: Column<T>[] = [
    {
      key: "name",
      header: "Nome",
      rowHeader: true,
      render: (i) => (
        <a className={linkClass()} href={`#${path}/${i.id}`}>
          {i.name}
        </a>
      ),
    },
    ...config.columns,
    { key: "category", header: "Categoria", render: (i) => i.category?.name ?? "Sem categoria" },
    {
      key: "status",
      header: "Situação",
      render: (i) => (
        <span className={i.active ? "text-green-800" : "text-ink-600"}>{i.active ? "Ativo" : "Inativo"}</span>
      ),
    },
  ];
  if (sortable)
    columns.push({
      key: "order",
      header: "Ordem",
      render: (i) => (
        <MoveButtons
          item={i}
          first={position(i) === 0}
          last={position(i) === (data?.total ?? 0) - 1}
          onMove={(direction) =>
            reorder.move(i, direction, {
              collection,
              entity: kind,
              scope: { categoryId: category === NONE ? null : Number(category) },
              loadIds,
            })
          }
        />
      ),
    });
  if (canEdit || canDelete)
    columns.push({
      key: "actions",
      header: "Ações",
      render: (i) => (
        <div className="flex flex-wrap gap-2">
          {canEdit ? (
            <Button
              variant="secondary"
              aria-label={`${i.active ? "Desativar" : "Ativar"} ${i.name}`}
              // sem `disabled` durante o envio, para o botão não perder o foco
              onClick={() => {
                if (!busy) toggle(i);
              }}
            >
              {i.active ? "Desativar" : "Ativar"}
            </Button>
          ) : null}
          {canDelete ? (
            <Button variant="ghost" aria-label={`Excluir ${i.name}`} onClick={() => setDeleting(i)}>
              Excluir
            </Button>
          ) : null}
        </div>
      ),
    });

  return (
    <section ref={container} className="flex flex-col gap-4">
      <PageHeader title={config.title}>
        {canCreate ? (
          <Button onClick={() => navigate(`${path}/novo`)}>
            <Plus aria-hidden="true" className="size-4" />
            Novo {one}
          </Button>
        ) : null}
      </PageHeader>
      <p className="max-w-3xl text-ink-700">{config.intro}</p>
      {categories.data?.items.length === 0 ? (
        <p className="max-w-3xl text-ink-700">
          Ainda não há categorias de {many}. Elas são opcionais e agrupam a lista no site.
          {canCreate ? (
            <>
              {" "}
              Se quiser agrupar,{" "}
              <a className={linkClass()} href="#/admin/diretorio/categorias">
                crie primeiro uma categoria
              </a>
              .
            </>
          ) : null}
        </p>
      ) : null}

      <search>
        <form onSubmit={search} className="flex flex-wrap items-end gap-3">
          <TextField
            id="busca-diretorio"
            label={config.searchLabel}
            value={typed}
            maxLength={120}
            onChange={(e) => setTyped(e.target.value)}
            className="w-72"
          />
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" className="size-4" />
            Buscar
          </Button>
          <NativeSelect
            id="filtro-categoria"
            label="Categoria"
            value={category}
            onChange={(v) => {
              setPage(1);
              setCategory(v);
            }}
            options={[
              { value: ALL, label: "Todas" },
              { value: NONE, label: "Sem categoria" },
              ...(categories.data?.items ?? []).map((c) => ({ value: String(c.id), label: c.name })),
            ]}
            className="w-56"
          />
          <NativeSelect
            id="filtro-situacao"
            label="Situação"
            value={active}
            onChange={(v) => {
              setPage(1);
              setActive(v);
            }}
            options={[
              { value: ALL, label: "Todas" },
              { value: "true", label: "Ativos" },
              { value: "false", label: "Inativos" },
            ]}
            className="w-44"
          />
        </form>
      </search>
      {canEdit && !sortable ? (
        <p className="text-sm text-ink-700">
          Para mudar a ordem, escolha uma categoria (ou “Sem categoria”) no filtro, sem busca e com a situação
          “Todas”.
        </p>
      ) : null}

      <ProblemAlert problem={problem ?? list.problem ?? categories.problem} />
      {sortable ? <ReorderStatus>{reorder.status}</ReorderStatus> : null}
      {/* sem resultado não há paginação, que é quem anuncia a quantidade */}
      <p role="status" className="sr-only">
        {filtered && data?.total === 0 && !list.busy ? "Nenhum resultado." : ""}
      </p>
      <Table
        caption={`${config.title} do diretório`}
        columns={columns}
        rows={rows}
        rowKey={(i) => i.id}
        busy={list.busy}
        failed={Boolean(list.problem)}
        emptyMessage={
          filtered ? `Nenhum ${one} encontrado com esses filtros.` : `Nenhum ${one} cadastrado ainda.`
        }
        pagination={
          data
            ? { page: data.page, pageSize: data.pageSize, total: data.total, onPageChange: setPage }
            : undefined
        }
      />

      {deleting ? (
        <DeleteDialog
          config={config}
          item={deleting}
          busy={busy}
          onConfirm={remove}
          onClose={async (stale) => {
            setDeleting(null);
            if (!stale) return;
            await list.reload();
            rescueFocus(container);
          }}
        />
      ) : null}
    </section>
  );
}

/** Confirmação de exclusão; os vínculos são lidos de novo ao abrir, para o aviso não estar velho. */
function DeleteDialog<T extends Item>({
  config,
  item,
  busy,
  onConfirm,
  onClose,
}: {
  config: ItemsConfig<T>;
  item: T;
  busy: boolean;
  onConfirm: (item: T) => void;
  /** `stale`: o item não pôde ser lido (ex.: já excluído), então a lista pode estar velha. */
  onClose: (stale: boolean) => void;
}) {
  const { api } = useSession();
  const { collection, itemSchema } = config;
  const fresh = useLoad(
    useCallback(
      () => api.get(`/directory/${collection}/${item.id}`, itemSchema),
      [api, collection, itemSchema, item.id],
    ),
  );
  const current = fresh.data ?? item;
  return (
    <ConfirmDialog
      title={`Excluir ${current.name}?`}
      description={`${config.deleteWarning(current)} A exclusão não pode ser desfeita. Para só tirar do site, use Desativar.`}
      confirmLabel="Excluir"
      busy={busy}
      confirmDisabled={!fresh.data}
      onConfirm={() => onConfirm(current)}
      onClose={() => onClose(fresh.problem !== null)}
    >
      <ProblemAlert problem={fresh.problem} />
    </ConfirmDialog>
  );
}
