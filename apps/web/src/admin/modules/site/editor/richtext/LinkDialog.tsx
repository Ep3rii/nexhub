import { type Link, linkSchema } from "@nexhub/shared/site/link";
import { type FormEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Alert } from "../../../../../ui/Alert.tsx";
import { Button } from "../../../../../ui/Button.tsx";
import { Dialog } from "../../../../../ui/Dialog.tsx";
import { controlClass, Field } from "../../../../../ui/Field.tsx";
import { TextField } from "../../../../../ui/TextField.tsx";
import type { PageOption } from "../../api.ts";

/**
 * Diálogo de link do campo de texto formatado (FR-009; research R6, R8): monta um `Link` tipado
 * (endereço da internet, e-mail, telefone ou página do site) e o valida com o mesmo `linkSchema`
 * do servidor antes de aplicar. Nada de `href` livre: o endereço final é montado só pelo
 * renderizador do site.
 */

export type LoadPages = (q: string, signal: AbortSignal) => Promise<PageOption[]>;
type Kind = Link["kind"];

const KIND_LABELS: Record<Kind, string> = {
  url: "Endereço da internet",
  email: "E-mail",
  tel: "Telefone",
  page: "Página do site",
};

const STATUS_LABELS: Record<PageOption["status"], string> = {
  draft: "rascunho",
  published: "publicada",
  changed: "publicada com alterações",
  unpublished: "despublicada",
};

export interface LinkDialogProps {
  open: boolean;
  /** Link existente (editar) ou nada (novo link). */
  initial: Link | null;
  /** Trecho que recebe o link, para contexto. */
  text: string;
  /** Busca de páginas (`GET /site/page-options`); sem ela, "Página do site" não aparece. */
  loadPages?: LoadPages | undefined;
  /** Perfil sem `site.pages: view`: nenhuma busca; "Página do site" explica e mantém a página atual. */
  pagesDenied?: boolean | undefined;
  onApply: (link: Link) => void;
  onRemove?: (() => void) | undefined;
  onClose: () => void;
}

function initialValue(link: Link | null, kind: Kind): string {
  if (!link || link.kind !== kind) return "";
  switch (link.kind) {
    case "url":
      return link.href;
    case "email":
      return link.address;
    case "tel":
      return link.number;
    default:
      return "";
  }
}

/** Monta o candidato a `Link` com os campos do formulário (validado depois pelo `linkSchema`). */
function candidate(kind: Kind, value: string, pageId: number | null): unknown {
  const v = value.trim();
  switch (kind) {
    case "url":
      return { kind, href: v };
    case "email":
      return { kind, address: v };
    case "tel":
      return { kind, number: v };
    default:
      return { kind, pageId: pageId ?? 0 };
  }
}

export function LinkDialog({
  open,
  initial,
  text,
  loadPages,
  pagesDenied = false,
  onApply,
  onRemove,
  onClose,
}: LinkDialogProps) {
  const formId = useId();
  const kinds = (Object.keys(KIND_LABELS) as Kind[]).filter((k) => k !== "page" || loadPages || pagesDenied);
  const startKind: Kind = initial && kinds.includes(initial.kind) ? initial.kind : "url";
  const [kind, setKind] = useState<Kind>(startKind);
  // o foco vai ao campo só ao abrir: trocar o tipo pelas setas não pode tirar o foco da lista (WCAG 3.2.2)
  const [focusField, setFocusField] = useState(true);
  const [value, setValue] = useState(() => initialValue(initial, startKind));
  const [pageId, setPageId] = useState<number | null>(initial?.kind === "page" ? initial.pageId : null);
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<PageOption[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pageList = useRef<HTMLSelectElement>(null);

  // busca de páginas com espera curta entre teclas; a resposta antiga é cancelada
  useEffect(() => {
    if (!open || kind !== "page" || !loadPages || pagesDenied) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      loadPages(query.trim(), ctrl.signal).then(
        (items) => {
          setPages(items);
          setLoadError(false);
        },
        () => {
          if (!ctrl.signal.aborted) setLoadError(true);
        },
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, kind, query, loadPages, pagesDenied]);

  // sem página escolhida, o React marcaria a primeira da lista, e clicar nela não dispararia a escolha
  useLayoutEffect(() => {
    if (pageId === null && pageList.current) pageList.current.selectedIndex = -1;
  });

  const changeKind = (next: Kind) => {
    setKind(next);
    setFocusField(false);
    setValue(initialValue(initial, next));
    setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // mesma página (inclusive uma indisponível, fora da busca): o link fica exatamente como estava
    if (kind === "page" && initial?.kind === "page" && initial.pageId === pageId) {
      onApply(initial);
      return;
    }
    const parsed = linkSchema.safeParse(candidate(kind, value, pageId));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        value.trim() === "" && kind !== "page"
          ? "Preencha este campo."
          : (issue?.message ?? "Link inválido."),
      );
      return;
    }
    onApply(parsed.data);
  };

  const pageChoices: PageOption[] = pages ?? [];
  const missingCurrent = pageId !== null && !pageChoices.some((p) => p.id === pageId);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={initial ? "Editar link" : "Inserir link"}
      description={text ? `Trecho: “${text.length > 80 ? `${text.slice(0, 80)}…` : text}”` : undefined}
      footer={
        <>
          {initial && onRemove ? (
            <Button type="button" variant="secondary" onClick={onRemove}>
              Remover link
            </Button>
          ) : null}
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} disabled={kind === "page" && pagesDenied && pageId === null}>
            Aplicar
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Tipo de link">
          {({ inputId }) => (
            <select
              id={inputId}
              value={kind}
              onChange={(e) => changeKind(e.target.value as Kind)}
              className={controlClass(false)}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          )}
        </Field>

        {kind === "url" && (
          <TextField
            label="Endereço"
            type="url"
            inputMode="url"
            placeholder="https://"
            hint="Endereço completo, começando por http:// ou https://. Abre em nova aba."
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error ?? undefined}
            required
            autoFocus={focusField}
          />
        )}
        {kind === "email" && (
          <TextField
            label="E-mail"
            type="email"
            inputMode="email"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error ?? undefined}
            required
            autoFocus={focusField}
          />
        )}
        {kind === "tel" && (
          <TextField
            label="Telefone"
            type="tel"
            inputMode="tel"
            hint="Números, espaços, parênteses, hífen e + no início."
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error ?? undefined}
            required
            autoFocus={focusField}
          />
        )}
        {kind === "page" && pagesDenied && (
          <div className="flex flex-col gap-1 text-sm">
            {pageId !== null && <p className="text-ink-900">Página nº {pageId}</p>}
            <p className="text-ink-700">
              Seu perfil não pode ver as páginas do site, por isso não dá para escolher páginas aqui.
            </p>
          </div>
        )}
        {kind === "page" && !pagesDenied && (
          <>
            <TextField
              label="Buscar página"
              type="search"
              value={query}
              maxLength={100}
              onChange={(e) => setQuery(e.target.value)}
              // Enter na busca não aplica o link
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
              autoFocus={focusField}
            />
            {loadError ? (
              <Alert variant="error">Não foi possível carregar as páginas. Tente de novo.</Alert>
            ) : null}
            <Field label="Página" error={error ?? undefined} required>
              {({ inputId, describedBy }) => (
                <select
                  id={inputId}
                  ref={pageList}
                  size={6}
                  value={pageId === null ? "" : String(pageId)}
                  onChange={(e) => {
                    setPageId(e.target.value ? Number(e.target.value) : null);
                    setError(null);
                  }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={describedBy}
                  className={controlClass(Boolean(error))}
                >
                  {missingCurrent ? (
                    <option value={String(pageId)}>Página atual do link (nº {pageId})</option>
                  ) : null}
                  {pageChoices.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.title} — /{p.slug} ({STATUS_LABELS[p.status]}
                      {p.loginOnly ? ", somente com login" : ""})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <p role="status" className="text-sm text-ink-700 empty:hidden">
              {pages !== null && pageChoices.length === 0 ? "Nenhuma página encontrada." : ""}
            </p>
          </>
        )}
      </form>
    </Dialog>
  );
}
