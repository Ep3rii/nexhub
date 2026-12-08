import {
  type DirectoryVisibilitySettings,
  directoryVisibilitySettingsSchema,
} from "@nexhub/shared/schemas/directory-visibility";
import {
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  useCallback,
  useRef,
} from "react";
import { Button, FormErrors } from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { Loading, PageHeader, ProblemAlert, useLoad } from "../common.tsx";
import { useVisibilityForm, VISIBILITY_PATH } from "./useVisibilityForm.ts";
import { VisibilityConflictNotice } from "./VisibilityConflictNotice.tsx";
import { VisibilityFieldRow } from "./VisibilityFieldRow.tsx";
import { DIRECTORY_KINDS, KIND_LABELS } from "./visibility-choices.ts";

/** Quem vê cada campo do diretório no site (T135, FR-030); só o Administrador abre esta tela. */
export default function VisibilityScreen(): ReactElement {
  const { api } = useSession();
  const settings = useLoad(
    useCallback(() => api.get(VISIBILITY_PATH, directoryVisibilitySettingsSchema), [api]),
  );
  return (
    <section className="flex max-w-4xl flex-col gap-4">
      <PageHeader title="Visibilidade dos campos" />
      <VisibilityExplanation />
      <ProblemAlert problem={settings.problem} />
      {settings.data ? <VisibilityForm settings={settings.data} /> : null}
      {settings.busy && !settings.data ? <Loading /> : null}
    </section>
  );
}

function VisibilityExplanation(): ReactElement {
  return (
    <div className="flex flex-col gap-2 text-ink-800">
      <p>
        Escolha quem vê cada campo do diretório no site. A escolha vale para todos os itens e também para a
        busca. O nome é sempre público.
      </p>
      <ul className="list-disc pl-5">
        <li>
          <strong>Todos</strong>: qualquer pessoa que abrir o site.
        </li>
        <li>
          <strong>Só com login</strong>: só quem entrou com usuário e senha. Se algum campo usar esta opção, o
          site mostra o botão "Entrar".
        </li>
        <li>
          <strong>Ninguém</strong>: não aparece no site, nem para quem entrou. Continua no painel.
        </li>
      </ul>
    </div>
  );
}

function unsavedSummary(count: number): string {
  if (count === 0) return "";
  return count === 1 ? "1 alteração não salva" : `${count} alterações não salvas`;
}

// O conflito pode chegar entre os dois cliques de um clique duplo, ou com o Enter preso: a repetição
// gravaria por cima da outra pessoa antes de alguém ler o aviso.
function ignoreRepeatedClick(event: MouseEvent): void {
  if (event.detail > 1) event.preventDefault();
}

function ignoreHeldEnter(event: KeyboardEvent): void {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}

function VisibilityForm({ settings }: { settings: DirectoryVisibilitySettings }): ReactElement {
  const form = useVisibilityForm(settings);
  const saveButton = useRef<HTMLButtonElement>(null);
  const unsavedCount = Object.keys(form.choices).length;

  function submit(event: FormEvent): void {
    event.preventDefault();
    void form.save();
  }

  function discard(): void {
    form.discard();
    // o botão "Descartar alterações", que tinha o foco, sai da tela
    saveButton.current?.focus();
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {DIRECTORY_KINDS.map((kind) => (
          <fieldset
            key={kind}
            className="flex min-w-0 flex-col gap-4 rounded-md border border-ink-300 bg-white p-4"
          >
            <legend className="px-1 text-lg font-semibold text-ink-900">{KIND_LABELS[kind]}</legend>
            {form.rows
              .filter((row) => row.entity === kind)
              .map((row) => (
                <VisibilityFieldRow
                  key={row.id}
                  row={row}
                  choice={form.choices[row.id]}
                  disabled={form.busy}
                  onChoose={(visibility) => form.choose(row, visibility)}
                />
              ))}
          </fieldset>
        ))}
      </div>
      {form.conflict ? <VisibilityConflictNotice changes={form.conflict} choices={form.choices} /> : null}
      <FormErrors errors={form.fields} title="Nada foi salvo:" reference={form.reference} />
      <ProblemAlert problem={form.problem} />
      <p role="status" className="font-medium text-ink-900 empty:hidden">
        {unsavedSummary(unsavedCount)}
      </p>
      <div className="flex flex-wrap gap-2">
        {/* sem `disabled` durante o envio: o botão perderia o foco; `save` ignora o segundo clique */}
        <Button
          ref={saveButton}
          type="submit"
          aria-disabled={form.busy || undefined}
          onClick={ignoreRepeatedClick}
          onKeyDown={ignoreHeldEnter}
        >
          {form.busy ? "Salvando…" : "Salvar"}
        </Button>
        {unsavedCount > 0 && !form.busy ? (
          <Button variant="secondary" onClick={discard}>
            Descartar alterações
          </Button>
        ) : null}
      </div>
    </form>
  );
}
