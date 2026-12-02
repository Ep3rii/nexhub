import {
  ACTIONS,
  type Action,
  type AreaDto,
  type ResourceDto,
  type RoleDetail,
  resourceListSchema,
  roleDetailSchema,
  type Scope,
} from "@mi/shared";
import { Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useId, useMemo, useState } from "react";
import { navigate, type Params } from "../../../router/index.ts";
import { Alert, Button, Checkbox, Dialog, FormErrors, TextField, useToast } from "../../../ui/index.ts";
import { ApiError, describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { Loading, PageHeader, type Problem, ProblemAlert, useLoad } from "../common.tsx";

/**
 * Editor de perfil (T080): nome, descrição e a matriz recurso × ação com alcance
 * Nenhum/Próprios/Todos e, nos recursos separados por área, a escolha das áreas (FR-023/023a).
 * Tudo é salvo de uma vez (`PUT /roles/:id`); edição concorrente → aviso de conflito.
 */

export const ACTION_LABEL: Record<Action, string> = {
  view: "Ver",
  create: "Criar",
  edit: "Editar",
  delete: "Excluir",
  publish: "Publicar",
};
const SCOPE_LABEL: Record<Scope, string> = { none: "Nenhum", own: "Próprios", all: "Todos" };

interface Cell {
  scope: Scope;
  allAreas: boolean;
  areaIds: number[];
}
type Matrix = Record<string, Cell>;
const key = (resource: string, action: Action) => `${resource}:${action}`;
const NONE: Cell = { scope: "none", allAreas: true, areaIds: [] };

function toMatrix(role: RoleDetail): Matrix {
  return Object.fromEntries(
    role.permissions.map((p) => [
      key(p.resource, p.action),
      { scope: p.scope, allAreas: p.allAreas, areaIds: p.areaIds },
    ]),
  );
}

export default function RoleEditorPage({ params }: { params: Params }) {
  const id = Number(params.id);
  const { api } = useSession();
  const role = useLoad(useCallback(() => api.get(`/roles/${id}`, roleDetailSchema), [api, id]));
  const catalog = useLoad(useCallback(() => api.get("/resources", resourceListSchema), [api]));

  if (role.problem || catalog.problem) {
    return (
      <section className="flex flex-col gap-4">
        <PageHeader title="Perfil" />
        <ProblemAlert problem={role.problem ?? catalog.problem} />
      </section>
    );
  }
  if (!role.data || !catalog.data) return <Loading />;
  return (
    <RoleEditor
      key={`${role.data.id}:${role.data.version}`}
      role={role.data}
      resources={catalog.data.items}
      areas={catalog.data.areas}
      onSaved={role.setData}
      onReload={role.reload}
    />
  );
}

function RoleEditor({
  role,
  resources,
  areas,
  onSaved,
  onReload,
}: {
  role: RoleDetail;
  resources: ResourceDto[];
  areas: AreaDto[];
  onSaved: (r: RoleDetail) => void;
  onReload: () => void;
}) {
  const { api, can, state } = useSession();
  const toast = useToast();
  const me = state.status === "ready" ? state.me : null;
  // delegação: quem não é administrador não altera o próprio perfil (o servidor também recusa)
  const ownRole = Boolean(me && !me.isAdmin && me.user.role.id === role.id);
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description);
  const [matrix, setMatrix] = useState<Matrix>(() => toMatrix(role));
  const [fields, setFields] = useState<Record<string, string> | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<{ resource: ResourceDto; action: Action } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const editable = !role.isSystem && !ownRole && can("access.roles", "edit");
  const columns = useMemo(
    () => ACTIONS.filter((a) => resources.some((r) => r.actions.includes(a))),
    [resources],
  );
  const areaName = useMemo(
    () => new Map(areas.map((a) => [a.id, a.active ? a.name : `${a.name} (desativada)`])),
    [areas],
  );

  const cell = (resource: string, action: Action) => matrix[key(resource, action)] ?? NONE;
  const setCell = (resource: string, action: Action, next: Cell) =>
    setMatrix((m) => ({ ...m, [key(resource, action)]: next }));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setFields({ name: "Informe o nome." });
      return;
    }
    const permissions = Object.entries(matrix)
      .filter(([, c]) => c.scope !== "none")
      .map(([k, c]) => {
        const [resource, action] = k.split(":") as [string, Action];
        return {
          resource,
          action,
          scope: c.scope,
          allAreas: c.allAreas,
          areaIds: c.allAreas ? [] : c.areaIds,
        };
      });
    setBusy(true);
    setFields(undefined);
    setProblem(null);
    try {
      const saved = await api.put(
        `/roles/${role.id}`,
        { name: name.trim(), description: description.trim(), permissions, version: role.version },
        roleDetailSchema,
      );
      toast({
        title: "Perfil salvo",
        description: "As permissões valem na próxima ação de cada usuário.",
        variant: "success",
      });
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.reason === "version_mismatch") setConflict(true);
      else if (err instanceof ApiError && err.fields) setFields(err.fields);
      else setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api.delete(`/roles/${role.id}`);
      toast({ title: "Perfil excluído", variant: "success" });
      navigate("/admin/perfis");
    } catch (err) {
      setDeleting(false);
      setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  function areaSummary(c: Cell): string {
    if (c.allAreas) return "Todas as áreas";
    if (c.areaIds.length === 0) return "Nenhuma área";
    return c.areaIds.map((a) => areaName.get(a) ?? `#${a}`).join(", ");
  }

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title={`Perfil: ${role.name}`}>
        {!role.isSystem && can("access.roles", "delete") ? (
          <Button variant="danger" onClick={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" className="size-4" />
            Excluir perfil
          </Button>
        ) : null}
      </PageHeader>
      <p>
        <a className="text-blue-800 underline" href="#/admin/perfis">
          Voltar para a lista de perfis
        </a>
      </p>
      {role.isSystem ? (
        <Alert variant="info">
          O perfil Administrador tem acesso total, inclusive a configurações e backup, e não pode ser alterado
          nem excluído.
        </Alert>
      ) : null}
      {ownRole ? (
        <Alert variant="info">
          Este é o seu perfil. Para mudar as suas próprias permissões, peça a um administrador.
        </Alert>
      ) : null}
      {!role.isSystem && !ownRole && me && !me.isAdmin && editable ? (
        <p className="max-w-3xl text-slate-700">
          Você só pode conceder permissões que você também tem; reduzir o que o perfil já tinha é sempre
          permitido.
        </p>
      ) : null}
      {conflict ? (
        <Alert variant="error">
          Outra pessoa salvou este perfil enquanto você editava. Recarregue para ver a versão atual (suas
          mudanças nesta tela serão descartadas).{" "}
          <Button variant="secondary" onClick={onReload}>
            Recarregar
          </Button>
        </Alert>
      ) : null}
      <ProblemAlert problem={problem} />

      {role.isSystem ? null : (
        <form onSubmit={save} noValidate className="flex flex-col gap-4">
          <FormErrors
            errors={fields}
            labels={{ name: "Nome", description: "Descrição", permissions: "Permissões" }}
          />
          <div className="flex max-w-2xl flex-col gap-4">
            <TextField
              id="role-name"
              label="Nome"
              required
              maxLength={60}
              readOnly={!editable}
              value={name}
              error={fields?.name}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              id="role-description"
              label="Descrição"
              maxLength={300}
              readOnly={!editable}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-sm">
              <caption className="mb-2 text-left text-base font-semibold text-slate-900">
                Permissões: Próprios = só o que a pessoa criou; Todos = de qualquer pessoa.
              </caption>
              <thead>
                <tr className="border-b border-slate-300 text-left">
                  <th scope="col" className="py-2 pr-4">
                    Recurso
                  </th>
                  {columns.map((a) => (
                    <th key={a} scope="col" className="px-2 py-2">
                      {ACTION_LABEL[a]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {resources.map((r) => (
                  <tr key={r.id} className="border-b border-slate-200 align-top">
                    <th scope="row" className="py-2 pr-4 text-left font-medium text-slate-900">
                      {r.label}
                    </th>
                    {columns.map((a) => {
                      if (!r.actions.includes(a)) {
                        return (
                          <td key={a} className="px-2 py-2 text-slate-500">
                            <span aria-hidden="true">—</span>
                            <span className="sr-only">Não se aplica</span>
                          </td>
                        );
                      }
                      const c = cell(r.id, a);
                      const scopes: Scope[] =
                        r.ownable && a !== "create" ? ["none", "own", "all"] : ["none", "all"];
                      return (
                        <td key={a} className="px-2 py-2">
                          <select
                            aria-label={`${r.label}: ${ACTION_LABEL[a]}`}
                            disabled={!editable}
                            value={c.scope}
                            onChange={(e) => setCell(r.id, a, { ...c, scope: e.target.value as Scope })}
                            className="min-h-10 rounded-md border border-slate-400 bg-white px-2 text-slate-900 disabled:bg-slate-100"
                          >
                            {scopes.map((s) => (
                              <option key={s} value={s}>
                                {SCOPE_LABEL[s]}
                              </option>
                            ))}
                          </select>
                          {r.areaScoped && c.scope !== "none" ? (
                            <button
                              type="button"
                              disabled={!editable}
                              onClick={() => setPicking({ resource: r, action: a })}
                              aria-label={`Áreas de ${r.label}: ${ACTION_LABEL[a]} (${areaSummary(c)})`}
                              className="mt-1 block max-w-44 truncate text-left text-xs text-blue-800 underline disabled:text-slate-600 disabled:no-underline"
                            >
                              {areaSummary(c)}
                            </button>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {editable ? (
            <div>
              <Button type="submit" loading={busy}>
                Salvar perfil
              </Button>
            </div>
          ) : null}
        </form>
      )}

      {picking ? (
        <AreaPicker
          title={`Áreas de ${picking.resource.label}: ${ACTION_LABEL[picking.action]}`}
          areas={areas}
          value={cell(picking.resource.id, picking.action)}
          onClose={() => setPicking(null)}
          onApply={(next) => {
            setCell(picking.resource.id, picking.action, next);
            setPicking(null);
          }}
        />
      ) : null}

      {deleting ? (
        <Dialog
          open
          role="alertdialog"
          onClose={() => setDeleting(false)}
          title="Excluir perfil?"
          description={
            role.userCount > 0
              ? `Há ${role.userCount} usuário(s) com este perfil. Mova-os para outro perfil antes de excluir.`
              : `O perfil ${role.name} e as permissões dele são removidos de vez.`
          }
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(false)}>
                Cancelar
              </Button>
              <Button variant="danger" loading={busy} disabled={role.userCount > 0} onClick={remove}>
                Excluir
              </Button>
            </>
          }
        />
      ) : null}
    </section>
  );
}

/** Escolha das áreas de uma célula: "todas" (explícito) ou só as marcadas (FR-023a). */
function AreaPicker({
  title,
  areas,
  value,
  onClose,
  onApply,
}: {
  title: string;
  areas: AreaDto[];
  value: Cell;
  onClose: () => void;
  onApply: (c: Cell) => void;
}) {
  const [all, setAll] = useState(value.allAreas);
  const [selected, setSelected] = useState<Set<number>>(() => new Set(value.areaIds));
  const group = useId();
  // áreas desativadas só aparecem se já estavam marcadas (não somem da permissão sem aviso)
  const shown = areas.filter((a) => a.active || selected.has(a.id));

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description="Restringir por área limita a permissão aos itens dessas áreas. Sem nenhuma área marcada, a permissão não vale para nada."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            onClick={() =>
              onApply({ ...value, allAreas: all, areaIds: all ? [] : [...selected].sort((a, b) => a - b) })
            }
          >
            Aplicar
          </Button>
        </>
      }
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Alcance por área</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name={group} checked={all} onChange={() => setAll(true)} className="size-4" />
          Todas as áreas (inclusive as criadas depois)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name={group} checked={!all} onChange={() => setAll(false)} className="size-4" />
          Só as áreas marcadas
        </label>
      </fieldset>
      {!all ? (
        <fieldset className="flex flex-col gap-2 border-t border-slate-200 pt-3">
          <legend className="mb-1 font-medium text-slate-900">Áreas</legend>
          {shown.length === 0 ? <p className="text-slate-700">Nenhuma área cadastrada.</p> : null}
          {shown.map((a) => (
            <Checkbox
              key={a.id}
              id={`area-${a.id}`}
              label={a.active ? a.name : `${a.name} (desativada)`}
              checked={selected.has(a.id)}
              onCheckedChange={(on) => {
                const next = new Set(selected);
                if (on) next.add(a.id);
                else next.delete(a.id);
                setSelected(next);
              }}
            />
          ))}
        </fieldset>
      ) : null}
    </Dialog>
  );
}
