import { formatDateTime } from "@nexhub/shared/i18n/format";
import { History } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { navigate } from "../../../../router/index.ts";
import { Alert, Button, ConfirmDialog, Dialog, useToast } from "../../../../ui/index.ts";
import { ApiError, describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { type PageDetail, type PageRefs, useSiteApi } from "../api.ts";
import { notifyReviewCountChanged } from "../review-count.ts";
import { blocksPublish, issueLines, plural, refText, warningText } from "./labels.ts";

/**
 * Ações da página (T093; contracts/api.md, "Páginas"; data-model, "Transições"):
 *
 * - **Publicar** com o `draftRev` da última pré-visualização (`previewRev`, vindo da T091): sem
 *   pré-visualizar não há o que publicar; se o rascunho mudou desde então (salvamento automático,
 *   outra aba), o servidor responde `409 rev_mismatch` e a tela pede uma nova pré-visualização.
 * - **Enviar para revisão** (quem edita sem poder publicar) e **Devolver com comentário** (quem
 *   publica, com a página em revisão; FR-020a). O comentário da devolução fica visível para a
 *   autora no aviso "Página devolvida".
 * - **Despublicar** e **Excluir** mostram antes quantas referências apontam para a página
 *   (`GET …/refs`, FR-024a); **Tornar inicial** pede confirmação. A página inicial não sai do ar
 *   nem é excluída (`409 is_home`).
 * - **Histórico** abre a tela de versões (T094).
 * - Avisos do rascunho (`broken_link`, `restricted_link`, `image_missing`, `incomplete`).
 *
 * As permissões na tela só escondem botões; quem decide é o servidor (alcance e áreas).
 */

export interface PageActionsProps {
  page: PageDetail;
  /** `draftRev` do rascunho pré-visualizado (T091); `null`/ausente = ainda não pré-visualizado. */
  previewRev?: number | null | undefined;
  /** Abre a pré-visualização (T091), quando a tela que usa as ações a oferece. */
  onPreview?: (() => void) | undefined;
  /** Recarrega o detalhe da página depois de uma ação ou de um conflito. */
  onChanged: () => void | Promise<void>;
  /** Depois de excluir (padrão: volta para a lista de páginas). */
  onDeleted?: (() => void) | undefined;
}

interface Notice {
  variant: "error" | "warning";
  title?: string;
  message: string;
  lines?: string[];
  reference?: string | undefined;
}

type Pending = "return" | "unpublish" | "delete" | "home" | null;

const REV_MISMATCH: Notice = {
  variant: "warning",
  title: "O rascunho mudou desde a pré-visualização",
  message:
    "Ele foi salvo de novo depois que você pré-visualizou (pelo salvamento automático ou em outra aba). Pré-visualize outra vez e publique o que você conferiu.",
};

function noticeFor(err: unknown): Notice {
  if (err instanceof ApiError && err.reason === "rev_mismatch") return REV_MISMATCH;
  const { message, reference } = describeError(err);
  const lines = err instanceof ApiError ? issueLines(err.issues) : [];
  const title =
    err instanceof ApiError && err.reason === "contrast_insufficient"
      ? "Contraste insuficiente"
      : err instanceof ApiError && err.reason === "content_invalid"
        ? "A página ainda não pode ser publicada"
        : undefined;
  return {
    variant: "error",
    message,
    reference,
    ...(title ? { title } : {}),
    ...(lines.length > 0 ? { lines } : {}),
  };
}

export function PageActions({ page, previewRev, onPreview, onChanged, onDeleted }: PageActionsProps) {
  const { can } = useSession();
  const site = useSiteApi();
  const toast = useToast();
  const publishHintId = useId();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  const canEdit = can("site.pages", "edit");
  const canPublish = can("site.pages", "publish");
  const canDelete = can("site.pages", "delete");
  const inReview = page.review.state === "pending";
  const live = page.live;
  const title = page.draft.title;
  const hasPreview = previewRev !== null && previewRev !== undefined;
  const publishBlocked = page.warnings.some(blocksPublish);

  /** Executa uma ação; erro vira aviso na tela, conflito recarrega o detalhe. */
  async function act(name: string, fn: () => Promise<void>): Promise<boolean> {
    setBusy(name);
    setNotice(null);
    try {
      await fn();
      return true;
    } catch (err) {
      setNotice(noticeFor(err));
      if (err instanceof ApiError && (err.reason === "version_mismatch" || err.reason === "rev_mismatch")) {
        await onChanged();
      }
      return false;
    } finally {
      setBusy(null);
    }
  }

  const publish = () =>
    act("publish", async () => {
      if (previewRev === null || previewRev === undefined) return;
      const r = await site.pages.publish(page.id, page.version, previewRev);
      toast({ title: `Página "${title}" publicada (versão ${r.liveVersion})`, variant: "success" });
      notifyReviewCountChanged();
      await onChanged();
    });

  const submit = () =>
    act("submit", async () => {
      await site.pages.submit(page.id, page.version);
      toast({ title: `Página "${title}" enviada para revisão`, variant: "success" });
      notifyReviewCountChanged();
      await onChanged();
    });

  async function returnWithComment(comment: string): Promise<void> {
    const ok = await act("return", async () => {
      await site.pages.return(page.id, comment, page.version);
      toast({ title: `Página "${title}" devolvida`, variant: "success" });
      notifyReviewCountChanged();
      await onChanged();
    });
    if (ok) setPending(null);
  }

  async function unpublish() {
    await act("unpublish", async () => {
      await site.pages.unpublish(page.id, page.version);
      toast({ title: `Página "${title}" despublicada`, variant: "success" });
      await onChanged();
    });
    setPending(null);
  }

  async function remove() {
    const ok = await act("delete", async () => {
      await site.pages.remove(page.id, page.version);
      toast({ title: `Página "${title}" excluída`, variant: "success" });
      notifyReviewCountChanged();
    });
    setPending(null);
    if (ok) (onDeleted ?? (() => navigate("/admin/site/paginas")))();
  }

  async function setHome() {
    await act("home", async () => {
      await site.pages.setHome(page.id, page.version);
      toast({ title: `"${title}" agora é a página inicial`, variant: "success" });
      await onChanged();
    });
    setPending(null);
  }

  return (
    <div className="flex flex-col gap-4">
      <ReviewNotice page={page} />
      {page.warnings.length > 0 ? (
        <Alert variant="warning" title="Avisos no conteúdo">
          <ul className="list-disc pl-5">
            {page.warnings.map((w) => (
              <li key={`${w.kind}:${w.path}`}>{warningText(w)}</li>
            ))}
          </ul>
          {publishBlocked ? (
            <p className="mt-1">Corrija os campos obrigatórios e as imagens antes de publicar.</p>
          ) : null}
        </Alert>
      ) : null}
      {pending === "return" ? null : <NoticeAlert notice={notice} />}

      <fieldset className="m-0 flex flex-wrap items-center gap-2 border-0 p-0">
        <legend className="sr-only">Ações da página</legend>
        {onPreview ? (
          <Button variant="secondary" onClick={onPreview}>
            Pré-visualizar
          </Button>
        ) : null}
        {canPublish ? (
          <Button
            loading={busy === "publish"}
            disabled={!hasPreview || busy !== null}
            aria-describedby={hasPreview ? undefined : publishHintId}
            onClick={publish}
          >
            Publicar
          </Button>
        ) : null}
        {canEdit && !canPublish && !inReview ? (
          <Button loading={busy === "submit"} disabled={busy !== null} onClick={submit}>
            Enviar para revisão
          </Button>
        ) : null}
        {canPublish && inReview ? (
          <Button
            variant="secondary"
            disabled={busy !== null}
            onClick={() => {
              setNotice(null);
              setPending("return");
            }}
          >
            Devolver com comentário
          </Button>
        ) : null}
        {canPublish && live && !page.isHome ? (
          <>
            <Button
              variant="secondary"
              disabled={busy !== null || live.loginOnly}
              aria-describedby={live.loginOnly ? `${publishHintId}-home` : undefined}
              onClick={() => setPending("home")}
            >
              Tornar inicial
            </Button>
            <Button variant="secondary" disabled={busy !== null} onClick={() => setPending("unpublish")}>
              Despublicar
            </Button>
          </>
        ) : null}
        <a
          href={`#/admin/site/paginas/${page.id}/historico`}
          className="inline-flex min-h-10 items-center gap-2 rounded-md border border-ink-400 bg-white px-4 py-2 text-sm font-medium text-ink-900 hover:bg-ink-100"
        >
          <History aria-hidden="true" className="size-4" />
          Histórico
        </a>
        {canDelete && !page.isHome ? (
          <Button variant="ghost" disabled={busy !== null} onClick={() => setPending("delete")}>
            Excluir
          </Button>
        ) : null}
      </fieldset>
      {canPublish && !hasPreview ? (
        <p id={publishHintId} className="text-sm text-ink-700">
          Pré-visualize o rascunho antes de publicar: é publicado exatamente o que você conferiu.
        </p>
      ) : null}
      {canPublish && live && !page.isHome && live.loginOnly ? (
        <p id={`${publishHintId}-home`} className="text-sm text-ink-700">
          Uma página somente com login não pode ser a página inicial.
        </p>
      ) : null}
      {page.isHome ? (
        <p className="text-sm text-ink-700">
          Esta é a página inicial: ela não pode ser despublicada nem excluída. Para isso, torne outra página
          inicial antes.
        </p>
      ) : null}

      {pending === "return" ? (
        <ReturnDialog
          title={title}
          notice={notice}
          busy={busy === "return"}
          onClose={() => setPending(null)}
          onConfirm={returnWithComment}
        />
      ) : null}
      {pending === "unpublish" ? (
        <RefsConfirm
          pageId={page.id}
          title={`Despublicar a página ${title}?`}
          description="A página sai do site público. O conteúdo e o histórico continuam guardados, e ela pode ser publicada de novo. Os links para ela deixam de aparecer no site."
          confirmLabel="Despublicar"
          busy={busy === "unpublish"}
          onConfirm={unpublish}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending === "delete" ? (
        <RefsConfirm
          pageId={page.id}
          title={`Excluir a página ${title}?`}
          description="A página, o rascunho e todas as versões publicadas são apagados. Não é possível desfazer. Os links para ela passam a apontar para uma página indisponível e deixam de aparecer no site."
          confirmLabel="Excluir"
          busy={busy === "delete"}
          onConfirm={remove}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending === "home" ? (
        <ConfirmDialog
          title={`Tornar ${title} a página inicial?`}
          description="O endereço principal do site passa a mostrar esta página. A página inicial atual continua publicada no próprio endereço."
          confirmLabel="Tornar inicial"
          danger={false}
          busy={busy === "home"}
          onConfirm={setHome}
          onClose={() => setPending(null)}
        />
      ) : null}
    </div>
  );
}

/** Estado da revisão: em revisão (quem e quando) ou devolvida, com o comentário (FR-020a). */
export function ReviewNotice({ page }: { page: PageDetail }) {
  const r = page.review;
  if (r.state === "pending") {
    const who = r.submittedBy?.displayName;
    return (
      <Alert variant="info" title="Em revisão">
        Aguardando publicação
        {who ? ` — enviada por ${who}` : ""}
        {r.submittedAt ? ` em ${formatDateTime(r.submittedAt)}` : ""}.
      </Alert>
    );
  }
  if (r.state === "returned") {
    const who = r.reviewedBy?.displayName;
    return (
      <Alert variant="warning" title="Página devolvida">
        {r.comment ? <p className="whitespace-pre-line">{r.comment}</p> : null}
        <p className="mt-1 text-sm">
          {who ? `Devolvida por ${who}` : "Devolvida"}
          {r.reviewedAt ? ` em ${formatDateTime(r.reviewedAt)}` : ""}. Edite e envie para revisão de novo.
        </p>
      </Alert>
    );
  }
  return null;
}

const COMMENT_MAX = 500;

function NoticeAlert({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <Alert
      variant={notice.variant}
      {...(notice.title ? { title: notice.title } : {})}
      reference={notice.reference}
    >
      <p>{notice.message}</p>
      {notice.lines ? (
        <ul className="mt-1 list-disc pl-5">
          {notice.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}
    </Alert>
  );
}

function ReturnDialog({
  title,
  notice,
  busy,
  onClose,
  onConfirm,
}: {
  title: string;
  /** Falha da devolução, mostrada no próprio diálogo (o comentário digitado fica). */
  notice: Notice | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: (comment: string) => Promise<void>;
}) {
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const id = useId();

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const clean = comment.trim();
    if (!clean) {
      setError("Escreva o comentário para quem editou.");
      return;
    }
    if (clean.length > COMMENT_MAX) {
      setError(`Use no máximo ${COMMENT_MAX} caracteres.`);
      return;
    }
    setError(undefined);
    await onConfirm(clean);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Devolver a página ${title}`}
      description="O comentário aparece para quem enviou a página, junto do aviso de que ela foi devolvida."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} onClick={() => submit()}>
            Devolver
          </Button>
        </>
      }
    >
      <NoticeAlert notice={notice} />
      <form onSubmit={submit} noValidate className="flex flex-col gap-1">
        <label htmlFor={`${id}-comentario`} className="text-sm font-medium text-ink-900">
          Comentário
          <span className="text-red-700" aria-hidden="true">
            {" "}
            *
          </span>
        </label>
        <p id={`${id}-dica`} className="text-sm text-ink-700">
          Até {COMMENT_MAX} caracteres ({comment.trim().length} usados).
        </p>
        <textarea
          id={`${id}-comentario`}
          required
          rows={4}
          maxLength={COMMENT_MAX}
          value={comment}
          aria-invalid={error ? true : undefined}
          aria-describedby={[`${id}-dica`, error ? `${id}-erro` : null].filter(Boolean).join(" ")}
          onChange={(e) => setComment(e.target.value)}
          className={`w-full rounded-md border bg-white px-3 py-2 text-ink-900 ${error ? "border-red-700" : "border-ink-500"}`}
        />
        {error ? (
          <p id={`${id}-erro`} className="text-sm font-medium text-red-800">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

/**
 * Confirmação de despublicar ou excluir com as referências à página (FR-024a): menu, cabeçalho,
 * rodapé e outras páginas, em rascunhos e versões publicadas. As páginas de origem que a pessoa
 * não pode ver só entram na contagem.
 */
function RefsConfirm({
  pageId,
  title,
  description,
  confirmLabel,
  busy,
  onConfirm,
  onClose,
}: {
  pageId: number;
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const site = useSiteApi();
  const [refs, setRefs] = useState<PageRefs | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    site.pages
      .refs(pageId, { signal: ctrl.signal })
      .then(setRefs)
      .catch((err: unknown) => {
        if ((err as Error)?.name !== "AbortError") setFailed(true);
      });
    return () => ctrl.abort();
  }, [site, pageId]);

  return (
    <ConfirmDialog
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      busy={busy}
      // sem saber das referências ainda, não confirma às cegas (a falha libera, com aviso)
      confirmDisabled={!refs && !failed}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <RefsSummary refs={refs} failed={failed} />
    </ConfirmDialog>
  );
}

function RefsSummary({ refs, failed }: { refs: PageRefs | null; failed: boolean }) {
  if (failed) {
    return (
      <p role="status" className="text-amber-950">
        Não foi possível conferir quantas referências apontam para esta página.
      </p>
    );
  }
  if (!refs) {
    return (
      <p role="status" className="text-ink-700">
        Conferindo referências…
      </p>
    );
  }
  if (refs.total === 0) {
    return (
      <p role="status" className="text-ink-700">
        Nenhum menu, cabeçalho, rodapé ou outra página aponta para esta página.
      </p>
    );
  }
  return (
    <div role="status" className="flex flex-col gap-1 text-ink-900">
      <p className="font-medium">
        {refs.total === 1 ? "Há 1 referência a esta página." : `Há ${refs.total} referências a esta página.`}
      </p>
      <ul className="list-disc pl-5">
        {refs.incoming.map((r) => (
          <li key={`${r.kind}:${r.id ?? ""}:${r.where}`}>{refText(r)}</li>
        ))}
        {refs.hidden.pages > 0 ? (
          <li>
            {plural(refs.hidden.pages, "página que você não pode ver", "páginas que você não pode ver")}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
