import {
  type DepartmentDto,
  departmentCreateSchema,
  departmentDtoSchema,
  departmentPatchSchema,
  directoryAreaOptionsSchema,
} from "@nexhub/shared/schemas/directory";
import { useCallback } from "react";
import type { Params } from "../../../router/index.ts";
import { Checkbox, TextField } from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { useLoad } from "../common.tsx";
import {
  categoryOptions,
  DepartmentPicker,
  departmentLabel,
  ENTRIES,
  NativeSelect,
  useCategories,
} from "./controls.tsx";
import { FormFrame, FormLoading } from "./FormParts.tsx";
import { type ItemFormConfig, useItemForm } from "./useItemForm.ts";

/** Cadastro e edição de departamento (T134, FR-027). */

const EMPTY = {
  name: "",
  acronym: "",
  categoryId: "",
  parentId: "",
  phone: "",
  extension: "",
  email: "",
  location: "",
  hours: "",
  manager: "",
  areaId: "",
  active: true,
};
type Draft = typeof EMPTY;

const LABELS: Record<keyof Draft, string> = {
  name: "Nome",
  acronym: "Sigla",
  categoryId: "Categoria",
  parentId: "Departamento superior",
  phone: "Telefone",
  extension: "Ramal",
  email: "E-mail",
  location: "Local",
  hours: "Horário de atendimento",
  manager: "Responsável",
  areaId: "Área de permissão",
  active: "Ativo",
};

const idText = (id: number | null) => (id === null ? "" : String(id));

const CONFIG: ItemFormConfig<DepartmentDto, Draft> = {
  kind: "department",
  collection: "departments",
  listPath: "/admin/diretorio/departamentos",
  noun: "Departamento",
  empty: EMPTY,
  toDraft: (d) => ({
    name: d.name,
    acronym: d.acronym,
    categoryId: idText(d.categoryId),
    parentId: idText(d.parentId),
    phone: d.phone ?? "",
    extension: d.extension ?? "",
    email: d.email ?? "",
    location: d.location ?? "",
    hours: d.hours ?? "",
    manager: d.manager ?? "",
    areaId: idText(d.areaId),
    active: d.active,
  }),
  linkKeys: ["categoryId", "parentId", "areaId"],
  itemSchema: departmentDtoSchema,
  createSchema: departmentCreateSchema,
  patchSchema: departmentPatchSchema,
};

const BACK = { path: CONFIG.listPath, label: "Voltar para a lista de departamentos" };

export default function DepartmentFormPage({ params }: { params: Params }) {
  const { api } = useSession();
  const id = params.id;
  const item = useLoad(
    useCallback(
      () =>
        id === undefined
          ? Promise.resolve(null)
          : api.get(`/directory/departments/${encodeURIComponent(id)}`, departmentDtoSchema),
      [api, id],
    ),
  );
  if (id !== undefined && String(item.data?.id) !== id)
    return <FormLoading title="Departamento" problem={item.problem} back={BACK} />;
  return <DepartmentForm key={id ?? "novo"} item={item.data} />;
}

function DepartmentForm({ item }: { item: DepartmentDto | null }) {
  const { api, can } = useSession();
  const form = useItemForm(CONFIG, item);
  const { base, draft, set, fields } = form;
  const categories = useCategories("department");
  const areas = useLoad(
    useCallback(() => api.get("/directory/area-options", directoryAreaOptionsSchema), [api]),
  );
  const editable = can(ENTRIES, item ? "edit" : "create");

  const areaOptions = (areas.data?.items ?? []).map((a) => ({ value: String(a.id), label: a.name }));
  // a lista só traz áreas ativas: o vínculo com outra continua até a pessoa trocá-lo
  if (draft.areaId && !areaOptions.some((a) => a.value === draft.areaId))
    areaOptions.unshift({
      value: draft.areaId,
      label: areas.data ? "Área atual (desativada ou excluída)" : "Área atual",
    });

  function currentValue(field: string): string {
    if (!base) return "";
    if (field === "categoryId") return base.category?.name ?? "";
    if (field === "parentId") return base.parent ? departmentLabel(base.parent) : "";
    if (field === "areaId")
      return base.areaId === null
        ? ""
        : (areas.data?.items.find((a) => a.id === base.areaId)?.name ?? "outra área");
    if (field === "active") return base.active ? "sim" : "não";
    return String(CONFIG.toDraft(base)[field as keyof Draft] ?? "");
  }

  const text = (key: Exclude<keyof Draft, "active">) => ({
    id: key,
    label: LABELS[key],
    value: draft[key],
    error: fields?.[key],
    readOnly: !editable,
    onChange: (e: { target: { value: string } }) => set(key, e.target.value),
  });

  return (
    <FormFrame
      title={item ? item.name : "Novo departamento"}
      back={BACK}
      labels={LABELS}
      form={form}
      editable={editable}
      submitLabel={item ? "Salvar alterações" : "Criar departamento"}
      noun="departamento"
      currentValue={currentValue}
    >
      <TextField {...text("name")} required maxLength={120} />
      <TextField
        {...text("acronym")}
        required
        maxLength={20}
        hint="Única no diretório. Letras, números, hífen, ponto e barra."
      />
      <NativeSelect
        id="categoryId"
        label={LABELS.categoryId}
        hint="Opcional. Agrupa os departamentos no site."
        error={fields?.categoryId ?? categories.problem?.message}
        disabled={!editable}
        value={draft.categoryId}
        options={categoryOptions(categories.data?.items ?? [], draft.categoryId, base?.category ?? null)}
        onChange={(v) => set("categoryId", v)}
      />
      <DepartmentPicker
        id="parentId"
        label={LABELS.parentId}
        searchLabel="Buscar departamento superior"
        hint="Opcional."
        error={fields?.parentId}
        disabled={!editable}
        value={draft.parentId}
        current={base?.parent ?? null}
        excludeId={item?.id}
        onChange={(v) => set("parentId", v)}
      />
      <TextField {...text("phone")} type="tel" maxLength={40} hint="Opcional. Ex.: (11) 5555-0000" />
      <TextField {...text("extension")} maxLength={20} hint="Opcional. Ex.: 2101 / 2102" />
      <TextField {...text("email")} type="email" maxLength={254} hint="Opcional." />
      <TextField {...text("location")} maxLength={200} hint="Opcional. Ex.: Bloco B, 2º andar" />
      <TextField {...text("hours")} maxLength={200} hint="Opcional. Ex.: segunda a sexta, das 8h às 17h" />
      <TextField {...text("manager")} maxLength={120} hint="Opcional. Quem responde pelo departamento." />
      <NativeSelect
        id="areaId"
        label={LABELS.areaId}
        hint="Opcional. Só registra o vínculo; não muda quem pode editar."
        error={fields?.areaId ?? areas.problem?.message}
        disabled={!editable}
        value={draft.areaId}
        options={[{ value: "", label: "Nenhuma" }, ...areaOptions]}
        onChange={(v) => set("areaId", v)}
      />
      <Checkbox
        id="active"
        label={LABELS.active}
        hint="Desmarcado, o departamento não aparece no site."
        error={fields?.active}
        disabled={!editable}
        checked={draft.active}
        onCheckedChange={(v) => set("active", v)}
      />
    </FormFrame>
  );
}
