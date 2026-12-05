import { controlClass, Field } from "../../../../../ui/Field.tsx";
import type { FieldBaseProps } from "./types.ts";
import { useDraft } from "./useDraft.ts";

/** Texto curto (T086). O limite do esquema vai no `maxLength`; recusa do modelo fica no campo. */
export function TextInput({
  label,
  value,
  onChange,
  hint,
  disabled,
  max,
  placeholder,
  type = "text",
}: FieldBaseProps<string> & {
  max: number;
  placeholder?: string | undefined;
  type?: "text" | "url" | "email" | "tel" | undefined;
}) {
  const { draft, error, change } = useDraft(value, onChange);
  return (
    <Field label={label} hint={hint} error={error ?? undefined}>
      {({ inputId, describedBy }) => (
        <input
          id={inputId}
          type={type}
          value={draft}
          maxLength={max}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={controlClass(Boolean(error))}
          onChange={(e) => change(e.target.value)}
        />
      )}
    </Field>
  );
}
