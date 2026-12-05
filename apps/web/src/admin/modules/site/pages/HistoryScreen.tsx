import { formatDateTime } from "@nexhub/shared/i18n/format";
import { useCallback, useState } from "react";
import type { Params } from "../../../../router/index.ts";
import { Alert, Button, type Column, ConfirmDialog, Table, useToast } from "../../../../ui/index.ts";
import { ApiError, describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { linkClass, PageHeader, ProblemAlert, useLoad } from "../../common.tsx";
import { useSiteApi, type VersionItem } from "../api.ts";
import { notifyReviewCountChanged } from "../review-count.ts";
import { issueLines, pageNotFound } from "./labels.ts";

/**
 * Histórico de versões publicadas (T094, mínimo da US5; FR-021): lista da mais nova para a mais
 * antiga com número, data e hora (`format.ts`) e autor, e "Restaurar como rascunho" com
 * confirmação. Restaurar é uma nova edição do rascunho: o site só muda ao publicar de novo, e a
 * página sai da revisão. Se a versão usa cores que o tema publicado atual não permite, o servidor
 * recusa com `400 contrast_insufficient` e a tela lista as combinações.
 *
 * `HistoryScreen` não conhece o tipo do documento: recebe como carregar e restaurar. A pré-
 * visualização de uma versão e o uso por menu e layout entram na US5 (T141).
 */

export interface HistoryData {
  items: VersionItem[];
  /** `version` atual do documento (controle de concorrência da restauração). */
  version: number;
  /** Nome do documento, para os títulos ("Histórico de Serviços"). */
  name: string;
}

export interface HistoryScreenProps {
  load: () => Promise<HistoryData>;
  restore: (n: number, version: number) => Promise<unknown>;
  /** Quem pode restaurar (a ação `edit` do recurso). */
  canRestore: boolean;
  backHref: string;
  backLabel: string;
}

interface Problem {
  title?: string;
  message: string;
  lines: string[];
  reference: string | undefined;
}

function problemFor(err: unknown, n: number): Problem {
  const { message, reference } = describeError(err);
  if (err instanceof ApiError && err.reason === "contrast_insufficient") {
    return {
      title: `A versão ${n} não pode ser restaurada com o tema atual`,
      message:
        "Ela usa combinações de texto e fundo com contraste abaixo do mínimo no tema publicado agora. Ajuste as cores no editor a partir do rascunho atual ou mude o tema.",
      lines: issueLines(err.issues),
      reference,
    };
  }
  return { message, lines: issueLines(err instanceof ApiError ? err.issues : undefined), reference };
}

export function HistoryScreen({ load, restore, canRestore, backHref, backLabel }: HistoryScreenProps) {
  const toast = useToast();
  const history = useLoad(load);
  const [confirm, setConfirm] = useState<VersionItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const data = history.data;

  async function doRestore(item: VersionItem) {
    if (!data) return;
    setBusy(true);
    setProblem(null);
    try {
      await restore(item.number, data.version);
      toast({
        title: `Versão ${item.number} restaurada como rascunho`,
        description: "Publique para o site mostrar este conteúdo.",
        variant: "success",
      });
      notifyReviewCountChanged();
      await history.reload();
    } catch (err) {
      setProblem(problemFor(err, item.number));
      if (err instanceof ApiError && err.reason === "version_mismatch") await history.reload();
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const columns: Column<VersionItem>[] = [
    {
      key: "number",
      header: "Versão",
      rowHeader: true,
      render: (v) => (
        <span className="flex flex-wrap items-center gap-2">
          {`Versão ${v.number}`}
          {v.live ? (
            <span className="rounded bg-green-50 px-2 py-0.5 text-xs font-medium text-green-900">No ar</span>
          ) : null}
        </span>
      ),
    },
    { key: "title", header: "Título", render: (v) => v.title ?? "—" },
    { key: "date", header: "Publicada em", render: (v) => formatDateTime(v.createdAt) },
    { key: "author", header: "Autor", render: (v) => v.createdBy?.displayName ?? "—" },
  ];
  if (canRestore) {
    columns.push({
      key: "actions",
      header: "Ações",
      render: (v) => (
        <Button
          variant="secondary"
          disabled={busy}
          aria-label={`Restaurar a versão ${v.number} como rascunho`}
          onClick={() => {
            setProblem(null);
            setConfirm(v);
          }}
        >
          Restaurar como rascunho
        </Button>
      ),
    });
  }

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title={data ? `Histórico de ${data.name}` : "Histórico"} />
      <p>
        <a className={linkClass()} href={backHref}>
          {backLabel}
        </a>
      </p>
      <p className="max-w-3xl text-ink-700">
        As últimas 50 versões publicadas, da mais nova para a mais antiga. Restaurar copia a versão para o
        rascunho; o site só muda quando o rascunho for publicado.
      </p>
      {problem ? (
        <Alert
          variant="error"
          {...(problem.title ? { title: problem.title } : {})}
          reference={problem.reference}
        >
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
      <ProblemAlert problem={history.problem} />
      <Table
        caption="Versões publicadas"
        columns={columns}
        rows={data?.items ?? []}
        rowKey={(v) => v.number}
        busy={history.busy}
        failed={Boolean(history.problem)}
        emptyMessage="Nenhuma versão publicada ainda."
      />
      {confirm ? (
        <ConfirmDialog
          title={`Restaurar a versão ${confirm.number} como rascunho?`}
          description={`O conteúdo, o título e a opção "somente com login" da versão ${confirm.number} substituem o rascunho atual, e alterações não publicadas do rascunho se perdem. O site continua igual até a próxima publicação; uma página em revisão sai da revisão.`}
          confirmLabel="Restaurar"
          danger={false}
          busy={busy}
          onConfirm={() => doRestore(confirm)}
          onClose={() => setConfirm(null)}
        />
      ) : null}
    </section>
  );
}

/** Histórico de uma página (`#/admin/site/paginas/:id/historico`), aberto pela ação "Histórico". */
export default function PageHistoryScreen({ params }: { params: Params }) {
  const site = useSiteApi();
  const { can } = useSession();
  const id = Number(params.id);
  const valid = Number.isInteger(id) && id > 0;

  const load = useCallback(async (): Promise<HistoryData> => {
    if (!valid) throw pageNotFound();
    const [page, versions] = await Promise.all([site.pages.get(id), site.pages.versions(id)]);
    return { items: versions.items, version: page.version, name: page.draft.title };
  }, [site, id, valid]);
  const restore = useCallback((n: number, version: number) => site.pages.restore(id, n, version), [site, id]);

  return (
    <HistoryScreen
      load={load}
      restore={restore}
      canRestore={can("site.pages", "edit")}
      backHref={`#/admin/site/paginas/${id}`}
      backLabel="Voltar para a página"
    />
  );
}
