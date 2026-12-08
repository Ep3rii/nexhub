import { isNavGroup, NAV_LIMITS, type NavDoc, type NavItem } from "@nexhub/shared/site/nav";
import { newNodeId } from "@nexhub/shared/site/tree";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Button, Dialog, TextField } from "../../../../ui/index.ts";
import type { PageOption } from "../api.ts";
import { PagePicker } from "../editor/fields/Link.tsx";
import { SelectInput } from "../editor/fields/Select.tsx";
import { FIELD_OK } from "../editor/fields/types.ts";
import { itemName, labelError, linkError, type NavLink, NO_PAGE } from "./nav-model.ts";

/** Campos do editor de menu (T116): diálogo de adicionar e edição do item selecionado. */

export type NewKind = NavLink["kind"] | "group";

const ROOT = "";
const TITLES: Record<NewKind, string> = {
  page: "Adicionar página",
  url: "Adicionar link externo",
  group: "Adicionar grupo",
};

function ErrorText({ children }: { children: string }) {
  return (
    <p role="alert" className="text-sm font-medium text-red-800">
      {children}
    </p>
  );
}

function LabelField({
  group,
  value,
  error,
  disabled,
  onChange,
}: {
  group: boolean;
  value: string;
  error: string | undefined;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <TextField
      label={group ? "Nome do grupo" : "Texto do item"}
      required
      maxLength={NAV_LIMITS.labelMax}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.currentTarget.value)}
      {...(error ? { error } : {})}
    />
  );
}

/** Página do site (seletor) ou endereço externo, conforme `link.kind`. */
function LinkField({
  link,
  error,
  disabled,
  onChange,
}: {
  link: NavLink;
  error: string | undefined;
  disabled?: boolean;
  onChange: (link: NavLink) => void;
}) {
  if (link.kind === "url")
    return (
      <TextField
        label="Endereço do link"
        hint="Comece com https:// ou http://."
        type="url"
        required
        maxLength={2048}
        value={link.href}
        disabled={disabled}
        onChange={(e) => onChange({ kind: "url", href: e.currentTarget.value.trim() })}
        {...(error ? { error } : {})}
      />
    );
  return (
    <div className="flex flex-col gap-1">
      <PagePicker
        value={link.pageId === NO_PAGE ? null : link.pageId}
        disabled={disabled}
        onChange={(pageId) => {
          onChange({ kind: "page", pageId });
          return FIELD_OK;
        }}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
    </div>
  );
}

const emptyLink = (kind: NavLink["kind"]): NavLink =>
  kind === "url" ? { kind, href: "" } : { kind, pageId: NO_PAGE };

export function AddItemDialog({
  kind,
  doc,
  defaultGroupId,
  pageOf,
  onAdd,
  onClose,
}: {
  kind: NewKind;
  doc: NavDoc;
  /** Grupo sugerido em "Colocar em" (o do item selecionado). */
  defaultGroupId: string | null;
  /** Página já listada pelo seletor (o título é a sugestão de texto). */
  pageOf: (id: number) => PageOption | undefined;
  /** Devolve o motivo da recusa, ou `null` se adicionou. */
  onAdd: (item: NavItem, groupId: string | null) => string | null;
  onClose: () => void;
}) {
  const formId = useId();
  const [label, setLabel] = useState("");
  const [typed, setTyped] = useState(false);
  const [link, setLink] = useState<NavLink>(() => emptyLink(kind === "url" ? "url" : "page"));
  const [groupId, setGroupId] = useState(defaultGroupId ?? ROOT);
  const [attempts, setAttempts] = useState(0);
  const tried = attempts > 0;
  const form = useRef<HTMLFormElement>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const groups = doc.items.filter(isNavGroup);

  const badLabel = labelError(label);
  const badLink = kind === "group" ? undefined : linkError(link);

  // recusado: o foco vai ao primeiro campo com erro, para o leitor de tela dizer o motivo
  const invalidField = kind === "page" && badLink ? "select" : '[aria-invalid="true"]';
  const invalidRef = useRef(invalidField);
  invalidRef.current = invalidField;
  useEffect(() => {
    if (attempts > 0) form.current?.querySelector<HTMLElement>(invalidRef.current)?.focus();
  }, [attempts]);

  function submit(e: FormEvent) {
    e.preventDefault();
    setAttempts((n) => n + 1);
    if (badLabel || badLink) return;
    const base = { id: newNodeId(), label: label.trim() };
    setRefused(
      kind === "group"
        ? onAdd({ ...base, children: [] }, null)
        : onAdd({ ...base, link }, groupId === ROOT ? null : groupId),
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={TITLES[kind]}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId}>
            Adicionar
          </Button>
        </>
      }
    >
      <form ref={form} id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {kind === "page" ? (
          <LinkField
            link={link}
            error={tried ? badLink : undefined}
            onChange={(next) => {
              setLink(next);
              const title = next.kind === "page" ? pageOf(next.pageId)?.title : undefined;
              if (!typed) setLabel((title ?? "").slice(0, NAV_LIMITS.labelMax));
            }}
          />
        ) : null}
        <LabelField
          group={kind === "group"}
          value={label}
          error={tried ? badLabel : undefined}
          onChange={(v) => {
            setTyped(v !== "");
            setLabel(v);
          }}
        />
        {kind === "url" ? (
          <LinkField link={link} error={tried ? badLink : undefined} onChange={setLink} />
        ) : null}
        {kind !== "group" && groups.length > 0 ? (
          <SelectInput
            label="Colocar em"
            value={groupId}
            options={[
              { value: ROOT, label: "Nível principal" },
              ...groups.map((g) => ({ value: g.id, label: `Grupo “${itemName(g)}”` })),
            ]}
            onChange={(v) => {
              setGroupId(v);
              setRefused(null);
              return FIELD_OK;
            }}
          />
        ) : null}
        {refused ? <ErrorText>{refused}</ErrorText> : null}
      </form>
    </Dialog>
  );
}

/** Texto e destino do item selecionado; incompleto, ele fica no menu e o campo mostra o motivo. */
export function ItemFields({
  item,
  disabled,
  canPickPage,
  onChange,
}: {
  item: NavItem;
  disabled: boolean;
  /** `false` = sem `site.pages: view`: o servidor recusaria (e auditaria) a lista de páginas. */
  canPickPage: boolean;
  onChange: (next: NavItem) => void;
}) {
  // destino do outro tipo, para voltar atrás na troca sem perder o que havia
  const [other, setOther] = useState<NavLink | null>(null);
  return (
    <>
      <LabelField
        group={isNavGroup(item)}
        value={item.label}
        error={labelError(item.label)}
        disabled={disabled}
        onChange={(label) => onChange({ ...item, label })}
      />
      {isNavGroup(item) ? null : (
        <>
          <SelectInput
            label="Tipo de destino"
            value={item.link.kind}
            disabled={disabled}
            options={[
              {
                value: "page",
                label: "Página do site",
                disabled: !canPickPage && item.link.kind !== "page" && other?.kind !== "page",
              },
              { value: "url", label: "Link externo" },
            ]}
            onChange={(v) => {
              const kind = v === "url" ? "url" : "page";
              setOther(item.link);
              onChange({ ...item, link: other?.kind === kind ? other : emptyLink(kind) });
              return FIELD_OK;
            }}
          />
          {item.link.kind === "page" && !canPickPage ? (
            <p className="text-sm text-ink-900">{`Página nº ${item.link.pageId}`}</p>
          ) : (
            <LinkField
              link={item.link}
              error={linkError(item.link)}
              disabled={disabled}
              onChange={(link) => onChange({ ...item, link })}
            />
          )}
        </>
      )}
    </>
  );
}
