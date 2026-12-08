import { formatDateTime } from "@nexhub/shared/i18n/format";
import { Eye, Pencil } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { Alert, Button, useToast } from "../../../../ui/index.ts";
import { ApiError, describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { Loading, PageHeader, ProblemAlert, useLoad } from "../../common.tsx";
import { type DocWarningDto, type GlobalDetail, useSiteApi } from "../api.ts";
import { blocksPublish, issueLines, warningText } from "../pages/labels.ts";
import { forgetPreviewedRev, usePreviewedRev } from "../preview/previewed-rev.ts";
import { LAYOUT_NAME, LAYOUT_PATH, type LayoutTarget } from "./parts.ts";

/**
 * Layout do site (T117; FR-025; US3): `#/admin/site/layout`. Mostra a situação do cabeçalho e do
 * rodapé e leva ao construtor e à pré-visualização de cada um. "Publicar" só fica ativo depois de
 * pré-visualizar o rascunho atual (o `draftRev` visto é o enviado), como nas páginas e no menu.
 *
 * As permissões na tela só escondem controles; quem decide é o servidor.
 */

export default function LayoutPage() {
  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Layout do site" />
      <p className="text-ink-700">O cabeçalho e o rodapé aparecem em todas as páginas do site.</p>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <LayoutPart target="header" />
        <LayoutPart target="footer" />
      </div>
    </section>
  );
}

const TITLE: Record<LayoutTarget, string> = { header: "Cabeçalho", footer: "Rodapé" };

const linkButton =
  "inline-flex min-h-10 items-center gap-2 rounded-md border border-ink-400 bg-white px-4 py-2 text-sm font-medium text-ink-900 hover:bg-ink-100";

function situation(detail: GlobalDetail): string {
  if (!detail.live) return "Ainda não publicado";
  return detail.live.rev === detail.draft.rev ? "Publicado" : "Com alterações não publicadas";
}

/** O aviso de link restrito das páginas fala da página que o contém. */
const layoutWarning = (w: DocWarningDto): string =>
  w.kind === "restricted_link"
    ? `Link para uma página somente com login: não aparece para quem não entrou no site (${w.path})`
    : warningText(w);

interface Problem {
  variant: "error" | "warning";
  title: string;
  message: string;
  lines: string[];
  reference?: string | undefined;
}

function problemOf(err: unknown, name: string): Problem {
  if (err instanceof ApiError && (err.reason === "rev_mismatch" || err.reason === "version_mismatch"))
    return {
      variant: "warning",
      title: "O rascunho mudou desde que você abriu esta tela",
      message: `O ${name} foi salvo ou publicado em outra aba ou por outra pessoa. A situação foi atualizada; confira e pré-visualize de novo antes de publicar.`,
      lines: [],
    };
  const { message, reference } = describeError(err);
  const lines = err instanceof ApiError ? issueLines(err.issues) : [];
  return { variant: "error", title: `O ${name} não foi publicado`, message, lines, reference };
}

function LayoutPart({ target }: { target: LayoutTarget }) {
  const site = useSiteApi();
  const toast = useToast();
  const { can } = useSession();
  const headingId = useId();
  const hintId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const part = useLoad(useCallback(() => site.globals.get(target), [site, target]));
  const previewRev = usePreviewedRev(target);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const name = LAYOUT_NAME[target];
  const canPublish = can("site.layout", "publish");
  const { data: detail } = part;

  let publishHint: string | null = null;
  if (detail?.live?.rev === detail?.draft.rev) publishHint = `O ${name} publicado já é igual ao rascunho.`;
  else if (detail && previewRev !== detail.draft.rev)
    publishHint = "Pré-visualize o rascunho antes de publicar: é publicado exatamente o que você conferiu.";

  async function publish(current: GlobalDetail) {
    setProblem(null);
    setBusy(true);
    try {
      const r = await site.globals.publish(target, current.version, current.draft.rev);
      forgetPreviewedRev(target);
      toast({ title: `${TITLE[target]} publicado (versão ${r.liveVersion})`, variant: "success" });
      await part.reload();
      // o botão fica desativado: o foco vai para o título da parte
      heading.current?.focus();
    } catch (err) {
      const next = problemOf(err, name);
      if (next.variant === "warning") {
        await part.reload();
        heading.current?.focus();
      }
      setProblem(next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-md border border-ink-300 bg-white p-4"
    >
      <h2
        ref={heading}
        id={headingId}
        tabIndex={-1}
        className="text-lg font-semibold text-ink-900 outline-none"
      >
        {TITLE[target]}
      </h2>
      <ProblemAlert problem={part.problem} />
      {!detail && part.busy ? <Loading /> : null}
      {!detail && !part.busy ? (
        <Button variant="secondary" className="self-start" onClick={() => void part.reload()}>
          Tentar de novo
        </Button>
      ) : null}
      {detail ? (
        <>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
            <dt className="font-medium text-ink-800">Situação</dt>
            <dd>{situation(detail)}</dd>
            <dt className="font-medium text-ink-800">Versão publicada</dt>
            <dd>
              {detail.live
                ? `Versão ${detail.live.number}, em ${formatDateTime(detail.live.publishedAt)}${
                    detail.live.publishedBy ? ` por ${detail.live.publishedBy.displayName}` : ""
                  }`
                : "Nenhuma"}
            </dd>
          </dl>
          {detail.warnings.length > 0 ? (
            <Alert variant="warning" title={`Avisos no ${name}`}>
              <ul className="list-disc pl-5">
                {detail.warnings.map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: um bloco pode ter avisos iguais; lista fixa
                  <li key={i}>{layoutWarning(w)}</li>
                ))}
              </ul>
              {detail.warnings.some(blocksPublish) ? (
                <p className="mt-1">Corrija os campos obrigatórios e as imagens antes de publicar.</p>
              ) : null}
            </Alert>
          ) : null}
          {problem ? (
            <Alert variant={problem.variant} title={problem.title} reference={problem.reference}>
              <p>{problem.message}</p>
              {problem.lines.length > 0 ? (
                <ul className="mt-1 list-disc pl-5">
                  {problem.lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              ) : null}
            </Alert>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <a className={linkButton} href={`#${LAYOUT_PATH[target]}/editar`}>
              <Pencil aria-hidden="true" className="size-4" />
              {can("site.layout", "edit") ? `Editar ${name}` : `Ver ${name}`}
            </a>
            <a className={linkButton} href={`#${LAYOUT_PATH[target]}/previa`}>
              <Eye aria-hidden="true" className="size-4" />
              {`Pré-visualizar ${name}`}
            </a>
            {canPublish ? (
              <Button
                loading={busy}
                disabled={publishHint !== null || busy}
                aria-describedby={publishHint ? hintId : undefined}
                onClick={() => void publish(detail)}
              >
                {`Publicar ${name}`}
              </Button>
            ) : null}
          </div>
          {canPublish && publishHint ? (
            <p id={hintId} className="text-sm text-ink-700">
              {publishHint}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
