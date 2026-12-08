import { type FormEvent, type ReactNode, useEffect, useRef } from "react";
import { navigate } from "../../../router/index.ts";
import { Alert, Button, FormErrors } from "../../../ui/index.ts";
import { Loading, PageHeader, type Problem, ProblemAlert } from "../common.tsx";

/** Moldura dos formulários de departamento e sistema (T134). */

interface Back {
  path: string;
  label: string;
}

function BackLink({ back }: { back: Back }) {
  return (
    <p>
      <a className="text-brand-800 underline" href={`#${back.path}`}>
        {back.label}
      </a>
    </p>
  );
}

export function FormLoading({
  title,
  problem,
  back,
}: {
  title: string;
  problem: Problem | null;
  back: Back;
}) {
  return (
    <section className="flex flex-col gap-4">
      <PageHeader title={title} />
      <BackLink back={back} />
      {problem ? <ProblemAlert problem={problem} /> : <Loading />}
    </section>
  );
}

export function FormFrame({
  title,
  back,
  labels,
  form,
  editable,
  submitLabel,
  noun,
  currentValue,
  children,
}: {
  title: string;
  back: Back;
  labels: Record<string, string>;
  form: {
    fields: Record<string, string> | undefined;
    reference: string | undefined;
    problem: Problem | null;
    busy: boolean;
    conflict: { clashes: string[] } | null;
    submit: (e: FormEvent) => void;
  };
  editable: boolean;
  submitLabel: string;
  /** "departamento" ou "sistema". */
  noun: string;
  /** Valor gravado agora em um campo, em texto (para o aviso de conflito). */
  currentValue: (field: string) => string;
  children: ReactNode;
}) {
  const container = useRef<HTMLElement>(null);
  // o título de FormLoading, que tinha o foco, sai da tela quando o item chega
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) container.current?.querySelector("h1")?.focus();
  }, []);
  return (
    <section ref={container} className="flex max-w-2xl flex-col gap-4">
      <PageHeader title={title} />
      <BackLink back={back} />
      <form onSubmit={form.submit} noValidate className="flex flex-col gap-4">
        <FormErrors errors={form.fields} labels={labels} reference={form.reference} />
        {children}
        {/* junto do botão: o aviso aparece onde a pessoa está depois de salvar */}
        {form.conflict ? (
          <Alert variant="warning">
            <p>
              Outra pessoa alterou este {noun} enquanto você editava. O que você digitou continua no
              formulário; os campos em que você não mexeu foram atualizados. Confira e salve de novo.
            </p>
            {form.conflict.clashes.length > 0 ? (
              <>
                <p className="mt-2">Campos que a outra pessoa também mudou (valor gravado agora):</p>
                <ul className="list-disc pl-5">
                  {form.conflict.clashes.map((k) => (
                    <li key={k}>
                      {labels[k] ?? k}: {currentValue(k) || "vazio"}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </Alert>
        ) : null}
        <ProblemAlert problem={form.problem} />
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={form.busy}>
              {submitLabel}
            </Button>
            <Button variant="secondary" onClick={() => navigate(back.path)}>
              Cancelar
            </Button>
          </div>
        ) : null}
      </form>
    </section>
  );
}
