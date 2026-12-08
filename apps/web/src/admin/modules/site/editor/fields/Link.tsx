import type { Link } from "@nexhub/shared/site/link";
import { linkSchema } from "@nexhub/shared/site/link";
import { useEffect, useId, useState } from "react";
import { controlClass, Field } from "../../../../../ui/Field.tsx";
import type { PageOption } from "../../api.ts";
import { SelectInput } from "./Select.tsx";
import { useFieldServices } from "./services.tsx";
import { FIELD_OK, type FieldBaseProps, type FieldResult } from "./types.ts";
import { useDraft } from "./useDraft.ts";

/**
 * Campo de link (T086; contracts/blocks.md, "Link"; FR-009): tipo do destino e o destino. Página
 * interna pelo seletor de páginas (`GET /site/page-options`); endereço da web, e-mail e telefone
 * digitados, conferidos pelo mesmo `linkSchema` do servidor antes de irem ao modelo (um endereço
 * pela metade fica só no campo, com a mensagem).
 */

type Kind = Link["kind"];
const NONE = "";

const KIND_LABELS: Record<Kind, string> = {
  page: "Página do site",
  url: "Endereço da web",
  email: "E-mail",
  tel: "Telefone",
};

const STATUS_LABELS: Record<PageOption["status"], string> = {
  draft: "rascunho",
  published: "publicada",
  changed: "publicada, com alterações",
  unpublished: "despublicada",
};

function check(link: Link): FieldResult {
  const parsed = linkSchema.safeParse(link);
  return parsed.success
    ? FIELD_OK
    : { ok: false, message: parsed.error.issues[0]?.message ?? "Link inválido." };
}

export function LinkInput({
  label,
  value,
  onChange,
  hint,
  disabled,
  optional = false,
}: FieldBaseProps<Link | undefined> & { optional?: boolean }) {
  const [kind, setKind] = useState<Kind | typeof NONE>(value?.kind ?? (optional ? NONE : "page"));
  // o tipo acompanha o modelo quando o valor muda por fora (desfazer, outro bloco)
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (value && value.kind !== kind) setKind(value.kind);
    if (!value && optional) setKind(NONE);
  }

  const options = [
    ...(optional ? [{ value: NONE, label: "Sem link" }] : []),
    ...(Object.keys(KIND_LABELS) as Kind[]).map((k) => ({ value: k, label: KIND_LABELS[k] })),
  ];

  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-ink-300 p-3">
      <legend className="px-1 text-sm font-medium text-ink-900">{label}</legend>
      {hint && <p className="text-sm text-ink-700">{hint}</p>}
      <SelectInput
        label="Tipo de destino"
        options={options}
        value={kind}
        disabled={disabled}
        onChange={(v) => {
          const next = v as Kind | typeof NONE;
          setKind(next);
          if (next === NONE) return onChange(undefined);
          // trocar de tipo apaga o destino anterior; o novo é preenchido abaixo
          return FIELD_OK;
        }}
      />
      {kind === "page" && (
        <PagePicker
          value={value?.kind === "page" ? value.pageId : null}
          disabled={disabled}
          onChange={(pageId) => onChange({ kind: "page", pageId })}
        />
      )}
      {(kind === "url" || kind === "email" || kind === "tel") && (
        <TypedDestination
          key={kind}
          kind={kind}
          value={value}
          disabled={disabled}
          onChange={(link) => {
            const r = check(link);
            return r.ok ? onChange(link) : r;
          }}
        />
      )}
    </fieldset>
  );
}

const TYPED: Record<
  "url" | "email" | "tel",
  { label: string; type: "url" | "email" | "tel"; max: number; hint: string }
> = {
  url: { label: "Endereço", type: "url", max: 2048, hint: "Comece com https:// ou http://." },
  email: { label: "Endereço de e-mail", type: "email", max: 254, hint: "Ex.: ouvidoria@exemplo.gov.br" },
  tel: { label: "Número", type: "tel", max: 30, hint: "Números, espaços, parênteses, hífen e + no início." },
};

function textOf(link: Link | undefined, kind: "url" | "email" | "tel"): string {
  if (!link || link.kind !== kind) return "";
  return link.kind === "url"
    ? link.href
    : link.kind === "email"
      ? link.address
      : link.kind === "tel"
        ? link.number
        : "";
}

function TypedDestination({
  kind,
  value,
  disabled,
  onChange,
}: {
  kind: "url" | "email" | "tel";
  value: Link | undefined;
  disabled?: boolean | undefined;
  onChange: (link: Link) => FieldResult;
}) {
  const spec = TYPED[kind];
  const { draft, error, change } = useDraft(textOf(value, kind), (text) => {
    const t = text.trim();
    const link: Link =
      kind === "url" ? { kind, href: t } : kind === "email" ? { kind, address: t } : { kind, number: t };
    return onChange(link);
  });
  return (
    <Field label={spec.label} hint={spec.hint} error={error ?? undefined}>
      {({ inputId, describedBy }) => (
        <input
          id={inputId}
          type={spec.type}
          value={draft}
          maxLength={spec.max}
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

/**
 * Seletor de página: busca pelo título ou endereço e lista as opções devolvidas pelo servidor
 * (só as páginas que quem edita pode ver). A página escolhida continua listada mesmo fora da busca.
 */
export function PagePicker(props: PagePickerProps) {
  if (!useFieldServices().pagesDenied) return <PageSearch {...props} />;
  return (
    <div className="flex flex-col gap-1 text-sm">
      {props.value !== null && <p className="text-ink-900">Página nº {props.value}</p>}
      <p className="text-ink-700">
        Seu perfil não pode ver as páginas do site, por isso não dá para escolher páginas aqui.
      </p>
    </div>
  );
}

interface PagePickerProps {
  value: number | null;
  disabled?: boolean | undefined;
  onChange: (pageId: number) => FieldResult;
}

function PageSearch({ value, disabled, onChange }: PagePickerProps) {
  const services = useFieldServices();
  const searchId = useId();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<PageOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<PageOption | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      services
        .pageOptions(q, ctrl.signal)
        .then((list) => {
          setItems(list);
          setFailed(false);
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setFailed(true);
        });
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, services]);

  const current = items?.find((p) => p.id === value) ?? (selected?.id === value ? selected : null);
  const list = items ?? [];
  const shown = current && !list.some((p) => p.id === current.id) ? [current, ...list] : list;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <label htmlFor={searchId} className="text-sm font-medium text-ink-900">
          Buscar página
        </label>
        <input
          id={searchId}
          type="search"
          value={q}
          maxLength={100}
          disabled={disabled}
          className={controlClass(false)}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <Field label="Página" error={error ?? (failed ? "Não foi possível carregar as páginas." : undefined)}>
        {({ inputId, describedBy }) => (
          <select
            id={inputId}
            value={value === null ? "" : String(value)}
            disabled={disabled}
            aria-describedby={describedBy}
            className={controlClass(Boolean(error))}
            onChange={(e) => {
              const id = Number(e.target.value);
              if (!Number.isInteger(id) || id <= 0) return;
              const r = onChange(id);
              setError(r.ok ? null : r.message);
              if (r.ok) setSelected(shown.find((p) => p.id === id) ?? null);
            }}
          >
            <option value="" disabled>
              {items === null
                ? "Carregando…"
                : shown.length === 0
                  ? "Nenhuma página encontrada"
                  : "Escolha uma página"}
            </option>
            {value !== null && !current && <option value={String(value)}>Página nº {value}</option>}
            {shown.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.title} (/{p.slug}) — {STATUS_LABELS[p.status] ?? p.status}
                {p.loginOnly ? ", somente com login" : ""}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
  );
}
