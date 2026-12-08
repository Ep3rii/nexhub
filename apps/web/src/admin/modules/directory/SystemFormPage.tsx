import {
  type SystemDto,
  systemCreateSchema,
  systemDtoSchema,
  systemPatchSchema,
} from "@nexhub/shared/schemas/directory";
import { useCallback } from "react";
import type { Params } from "../../../router/index.ts";
import { controlClass, Field } from "../../../ui/Field.tsx";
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

/** Cadastro e edição de sistema (T134, FR-027). */

const EMPTY = {
  name: "",
  url: "",
  description: "",
  categoryId: "",
  departmentId: "",
  internal: true,
  active: true,
};
type Draft = typeof EMPTY;

const LABELS: Record<keyof Draft, string> = {
  name: "Nome",
  url: "Endereço",
  description: "Descrição",
  categoryId: "Categoria",
  departmentId: "Departamento responsável",
  internal: "Tipo",
  active: "Ativo",
};

const CONFIG: ItemFormConfig<SystemDto, Draft> = {
  kind: "system",
  collection: "systems",
  listPath: "/admin/diretorio/sistemas",
  noun: "Sistema",
  empty: EMPTY,
  toDraft: (s) => ({
    name: s.name,
    url: s.url,
    description: s.description ?? "",
    categoryId: s.categoryId === null ? "" : String(s.categoryId),
    departmentId: s.departmentId === null ? "" : String(s.departmentId),
    internal: s.internal,
    active: s.active,
  }),
  linkKeys: ["categoryId", "departmentId"],
  itemSchema: systemDtoSchema,
  createSchema: systemCreateSchema,
  patchSchema: systemPatchSchema,
};

const BACK = { path: CONFIG.listPath, label: "Voltar para a lista de sistemas" };

export default function SystemFormPage({ params }: { params: Params }) {
  const { api } = useSession();
  const id = params.id;
  const item = useLoad(
    useCallback(
      () =>
        id === undefined
          ? Promise.resolve(null)
          : api.get(`/directory/systems/${encodeURIComponent(id)}`, systemDtoSchema),
      [api, id],
    ),
  );
  if (id !== undefined && String(item.data?.id) !== id)
    return <FormLoading title="Sistema" problem={item.problem} back={BACK} />;
  return <SystemForm key={id ?? "novo"} item={item.data} />;
}

function SystemForm({ item }: { item: SystemDto | null }) {
  const { can } = useSession();
  const form = useItemForm(CONFIG, item);
  const { base, draft, set, fields } = form;
  const categories = useCategories("system");
  const editable = can(ENTRIES, item ? "edit" : "create");

  function currentValue(field: string): string {
    if (!base) return "";
    if (field === "categoryId") return base.category?.name ?? "";
    if (field === "departmentId") return base.department ? departmentLabel(base.department) : "";
    if (field === "internal") return base.internal ? "Interno" : "Externo";
    if (field === "active") return base.active ? "sim" : "não";
    return String(CONFIG.toDraft(base)[field as keyof Draft] ?? "");
  }

  return (
    <FormFrame
      title={item ? item.name : "Novo sistema"}
      back={BACK}
      labels={LABELS}
      form={form}
      editable={editable}
      submitLabel={item ? "Salvar alterações" : "Criar sistema"}
      noun="sistema"
      currentValue={currentValue}
    >
      <TextField
        id="name"
        label={LABELS.name}
        hint="Único no diretório."
        required
        maxLength={120}
        readOnly={!editable}
        value={draft.name}
        error={fields?.name}
        onChange={(e) => set("name", e.target.value)}
      />
      <TextField
        id="url"
        label={LABELS.url}
        hint="Endereço completo, começando por http:// ou https://."
        type="url"
        required
        maxLength={2048}
        readOnly={!editable}
        value={draft.url}
        error={fields?.url}
        onChange={(e) => set("url", e.target.value)}
      />
      <Field
        id="description"
        label={LABELS.description}
        hint="Opcional. Até 500 caracteres, sem quebra de linha."
        error={fields?.description}
      >
        {({ inputId, describedBy }) => (
          <textarea
            id={inputId}
            rows={3}
            maxLength={500}
            readOnly={!editable}
            value={draft.description}
            aria-invalid={fields?.description ? true : undefined}
            aria-describedby={describedBy}
            className={controlClass(Boolean(fields?.description))}
            // o campo é de uma linha só (schemas/directory.ts): quebras, inclusive coladas, viram espaço
            onChange={(e) => set("description", e.target.value.replace(/[\r\n]+/g, " "))}
          />
        )}
      </Field>
      <NativeSelect
        id="categoryId"
        label={LABELS.categoryId}
        hint="Opcional. Agrupa os sistemas no site."
        error={fields?.categoryId ?? categories.problem?.message}
        disabled={!editable}
        value={draft.categoryId}
        options={categoryOptions(categories.data?.items ?? [], draft.categoryId, base?.category ?? null)}
        onChange={(v) => set("categoryId", v)}
      />
      <DepartmentPicker
        id="departmentId"
        label={LABELS.departmentId}
        searchLabel="Buscar departamento responsável"
        hint="Opcional."
        error={fields?.departmentId}
        disabled={!editable}
        value={draft.departmentId}
        current={base?.department ?? null}
        onChange={(v) => set("departmentId", v)}
      />
      <NativeSelect
        id="internal"
        label={LABELS.internal}
        hint="Interno: da própria organização. Externo: de outra organização."
        error={fields?.internal}
        disabled={!editable}
        value={draft.internal ? "interno" : "externo"}
        options={[
          { value: "interno", label: "Interno" },
          { value: "externo", label: "Externo" },
        ]}
        onChange={(v) => set("internal", v === "interno")}
      />
      <Checkbox
        id="active"
        label={LABELS.active}
        hint="Desmarcado, o sistema não aparece no site."
        error={fields?.active}
        disabled={!editable}
        checked={draft.active}
        onCheckedChange={(v) => set("active", v)}
      />
    </FormFrame>
  );
}
