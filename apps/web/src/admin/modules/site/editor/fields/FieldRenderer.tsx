import type { DirectoryKind } from "@nexhub/shared/schemas/directory";
import type { Link } from "@nexhub/shared/site/link";
import type { TableData } from "@nexhub/shared/site/nodes/table";
import type { TextDoc } from "@nexhub/shared/site/richtext";
import type { Space } from "@nexhub/shared/site/style/tokens";
import { CategoriesInput } from "./Categories.tsx";
import { ImageInput } from "./Image.tsx";
import { LinkInput } from "./Link.tsx";
import { ListInput } from "./List.tsx";
import { NumberInput } from "./Number.tsx";
import { RichTextInput } from "./RichText.tsx";
import { SelectInput } from "./Select.tsx";
import { SpacingInput } from "./Spacing.tsx";
import { TableInput } from "./Table.tsx";
import { TextInput } from "./Text.tsx";
import { TextareaInput } from "./Textarea.tsx";
import { ToggleInput } from "./Toggle.tsx";
import type { FieldDef, FieldResult } from "./types.ts";

/**
 * Monta os campos declarados em `editorBlocks` (T086, T088). `onPatch` recebe só as props
 * alteradas (um comando `updateProps`); `undefined` apaga uma prop opcional. Campos `object` e
 * `list` montam os subcampos sobre o objeto ou o item, e devolvem a prop inteira.
 */

type Props = Record<string, unknown>;
export type PatchFn = (patch: Props) => FieldResult;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const isObject = (v: unknown): v is Props => typeof v === "object" && v !== null && !Array.isArray(v);

export function FieldList({
  fields,
  props,
  onPatch,
}: {
  fields: readonly FieldDef[];
  props: Props;
  onPatch: PatchFn;
}) {
  return (
    <div className="flex flex-col gap-4">
      {fields
        .filter((f) => f.visible?.(props) ?? true)
        .map((f) => (
          <FieldRenderer key={f.key} def={f} props={props} onPatch={onPatch} />
        ))}
    </div>
  );
}

export function FieldRenderer({ def, props, onPatch }: { def: FieldDef; props: Props; onPatch: PatchFn }) {
  const raw = props[def.key];
  const set = (value: unknown): FieldResult => {
    const empty = value === undefined || (def.optional === true && value === "");
    const patch: Props = { [def.key]: empty && def.optional ? undefined : value };
    return onPatch(def.effects ? { ...patch, ...def.effects(value, props) } : patch);
  };
  const common = { label: def.label, hint: def.hint };

  switch (def.kind) {
    case "text":
      return (
        <TextInput
          {...common}
          max={def.max}
          placeholder={def.placeholder}
          type={def.inputType}
          value={str(raw)}
          onChange={set}
        />
      );
    case "textarea":
      return <TextareaInput {...common} max={def.max} rows={def.rows} value={str(raw)} onChange={set} />;
    case "number":
      return (
        <NumberInput
          {...common}
          min={def.min}
          max={def.max}
          value={typeof raw === "number" ? raw : def.min}
          onChange={set}
        />
      );
    case "select":
      return <SelectInput {...common} options={def.options} value={str(raw)} onChange={set} />;
    case "toggle":
      return <ToggleInput {...common} value={raw === true} onChange={set} />;
    case "spacing":
      return (
        <SpacingInput
          {...common}
          allowDefault={def.optional === true}
          value={typeof raw === "string" ? (raw as Space) : undefined}
          onChange={set}
        />
      );
    case "link":
      return (
        <LinkInput
          {...common}
          optional={def.optional === true}
          value={isObject(raw) ? (raw as Link) : undefined}
          onChange={set}
        />
      );
    case "image": {
      const altKey = def.altKey;
      return (
        <ImageInput
          {...common}
          optional={def.optional === true}
          value={typeof raw === "number" ? raw : null}
          onChange={set}
          onPick={(img) => {
            const patch: Props = { [def.key]: img.id };
            // texto alternativo padrão da imagem, se o bloco ainda não tem um e não é decorativa
            if (altKey && str(props[altKey]).trim() === "" && props.decorative !== true && img.altDefault)
              patch[altKey] = img.altDefault;
            return onPatch(patch);
          }}
        />
      );
    }
    case "richtext":
      return <RichTextInput {...common} value={raw as TextDoc} onChange={set} />;
    case "table":
      return <TableInput {...common} value={raw as TableData} onChange={set} />;
    case "categories": {
      const kinds = props[def.kindsKey];
      return (
        <CategoriesInput
          {...common}
          kinds={Array.isArray(kinds) ? (kinds as DirectoryKind[]) : []}
          value={Array.isArray(raw) ? (raw as number[]) : []}
          onChange={(next) =>
            onPatch({
              ...(next.kinds ? { [def.kindsKey]: next.kinds } : {}),
              ...(next.categoryIds ? { [def.key]: next.categoryIds } : {}),
            })
          }
        />
      );
    }
    case "object": {
      const obj = isObject(raw) ? raw : {};
      return (
        <fieldset className="flex flex-col gap-3 rounded-md border border-ink-300 p-3">
          <legend className="px-1 text-sm font-medium text-ink-900">{def.label}</legend>
          {def.hint && <p className="text-sm text-ink-700">{def.hint}</p>}
          <FieldList fields={def.fields} props={obj} onPatch={(patch) => set(merge(obj, patch))} />
        </fieldset>
      );
    }
    case "list": {
      const items = Array.isArray(raw) ? (raw as Props[]) : [];
      return (
        <ListInput<Props>
          {...common}
          max={def.max}
          itemLabel={def.itemLabel}
          newItem={def.newItem}
          describe={def.describe}
          value={items}
          onChange={set}
          renderItem={(item, _i, onItemChange) => (
            <FieldList
              fields={def.itemFields}
              props={item}
              onPatch={(patch) => onItemChange(merge(item, patch))}
            />
          )}
        />
      );
    }
  }
}

/** Aplica um patch (com `undefined` = apagar) sobre um objeto, sem mutar. */
export function merge(base: Props, patch: Props): Props {
  const out: Props = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
}
