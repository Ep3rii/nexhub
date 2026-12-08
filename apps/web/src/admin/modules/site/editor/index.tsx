import { formatTime } from "@nexhub/shared/i18n/format";
import { type PageDraft, pageTitleSchema } from "@nexhub/shared/schemas/site";
import { type Doc, validateDoc, walkDoc } from "@nexhub/shared/site/doc";
import { contrastReport } from "@nexhub/shared/site/style/contrast";
import { themePalette } from "@nexhub/shared/site/theme";
import { Eye, Redo2, Save, Undo2 } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useState } from "react";
import { navigate, type Params } from "../../../../router/index.ts";
import { Alert } from "../../../../ui/Alert.tsx";
import { Button } from "../../../../ui/Button.tsx";
import { TextField } from "../../../../ui/TextField.tsx";
import { ApiError, describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { type PageDetail, type ThemeRef, useSiteApi } from "../api.ts";
import { issueLines } from "../pages/labels.ts";
import { unresolve } from "../unresolve.ts";
import {
  AutosaveIndicator,
  AutosaveNotices,
  draftKey,
  RecoveryPrompt,
  useAutosave,
} from "./autosave/index.ts";
import { Canvas, type CanvasWidth, CanvasWidthPicker } from "./canvas/index.ts";
import { frameSelector } from "./canvas/NodeFrame.tsx";
import { useEditorDnd } from "./canvas/useEditorDnd.ts";
import { DndRoot } from "./dnd/index.ts";
import { SiteFieldServices } from "./fields/services.tsx";
import { EDITOR_TEXT as T } from "./i18n.ts";
import { EditorModelProvider, useEditor, useEditorModel } from "./model/index.ts";
import { type OpenedDoc, openDoc } from "./open.ts";
import { BlockPalette } from "./palette/index.ts";
import { PropertiesPanel } from "./properties/index.ts";
import { EditorAnnouncer, useAnnounce } from "./structure/Announcer.tsx";
import { StructurePanel } from "./structure/StructurePanel.tsx";
import "./editor.css";

/**
 * Construtor visual (T090; research R22, R25; FR-006 a FR-013, FR-017a, FR-018, FR-043): a tela
 * que junta o modelo (`useEditorModel`), o canvas com o `renderDoc` do site, a paleta, a Estrutura,
 * o painel de propriedades, o salvamento automático com a cópia local e o acesso à
 * pré-visualização. Carregada sob demanda (`lazy()` em `site/index.ts`): o dnd-kit e o ProseMirror
 * só são baixados quando alguém abre o editor.
 *
 * - **Alvo** (`target`): nesta etapa só `page` (`#/admin/site/paginas/:id/editar`). Cabeçalho e
 *   rodapé (US3, T117) e seções salvas e modelos (US7, T165) entram como novos alvos.
 * - **Ao abrir** (FR-013): o rascunho chega migrado do servidor e passa de novo por `openDoc`
 *   (também a cópia local recuperada). Tipo numa versão mais nova que a conhecida recusa a edição
 *   com mensagem; a conversão só é gravada no próximo salvamento.
 * - **Conteúdo salvo**: título, "somente com login" e documento (`PUT …/draft`). O "Salvar" grava
 *   na hora (`autosave: false`); o salvamento automático cuida do resto (30 s, ao sair).
 * - **Desfazer/Refazer**: botões e Ctrl+Z, Ctrl+Shift+Z e Ctrl+Y fora dos campos de texto (que
 *   têm o próprio desfazer).
 * - **Pré-visualizar** salva antes o que estiver pendente e abre a pré-visualização da página
 *   (T091), que guarda o `draftRev` para publicar.
 */

/** Alvos do editor. Só `page` nesta etapa (US1). */
export type EditorTarget = "page";

/** Conteúdo do rascunho de uma página: o que o salvamento envia e a cópia local guarda. */
export interface PageContent {
  title: string;
  loginOnly: boolean;
  doc: Doc;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Formato da cópia local de uma página (a recuperada passa ainda por `openDoc`). */
export function isPageContent(value: unknown): value is PageContent {
  return (
    isObject(value) &&
    typeof value.title === "string" &&
    typeof value.loginOnly === "boolean" &&
    isObject(value.doc) &&
    Array.isArray(value.doc.nodes)
  );
}

/** Corpo do `PUT /site/pages/:id/draft`. */
export function pageDraftBody(req: {
  content: PageContent;
  version: number;
  autosave: boolean;
  themeVersionId: number | undefined;
}): PageDraft {
  const body: PageDraft = {
    title: req.content.title,
    loginOnly: req.content.loginOnly,
    // grava o formato sem os dados resolvidos pela leitura do editor (imagens e links)
    doc: unresolve(req.content.doc) as unknown as PageDraft["doc"],
    version: req.version,
    autosave: req.autosave,
  };
  if (req.themeVersionId !== undefined) body.themeVersionId = req.themeVersionId;
  return body;
}

/** Atalho de desfazer/refazer, fora de campos que têm o próprio desfazer. */
export function historyKey(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "target">,
): "undo" | "redo" | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const target = event.target as Element | null;
  if (target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])"))
    return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && !event.shiftKey) return "redo";
  return null;
}

// ------------------------------------------------------------------ tela

type Load =
  | { kind: "loading" }
  | { kind: "ready"; page: PageDetail; opened: OpenedDoc }
  | { kind: "error"; title?: string; message: string; lines: string[]; reference: string | undefined };

/** Falha ao abrir: o servidor recusa a edição de um tipo mais novo com `content_invalid`. */
function loadError(err: unknown): Extract<Load, { kind: "error" }> {
  const { message, reference } = describeError(err);
  if (err instanceof ApiError && err.reason === "content_invalid") {
    const newer = (err.issues ?? []).some(
      (i) => isObject(i) && typeof i.field === "string" && i.field.startsWith("types."),
    );
    const lines = issueLines(err.issues);
    return newer
      ? { kind: "error", title: T.newerFormat, message: T.newerFormatBody, lines, reference }
      : { kind: "error", title: T.invalidDoc, message, lines, reference };
  }
  return { kind: "error", message, lines: [], reference };
}

export function EditorScreen({ target, params }: { target: EditorTarget; params: Params }): ReactNode {
  const site = useSiteApi();
  const pageId = Number(params.id);
  const valid = target === "page" && Number.isInteger(pageId) && pageId > 0;
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  /** Recarregar (depois de um conflito): busca de novo e remonta o editor. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    void round; // só dispara a nova busca
    if (!valid) return;
    const ctrl = new AbortController();
    setLoad({ kind: "loading" });
    site.pages
      .get(pageId, { signal: ctrl.signal })
      .then((page) => {
        if (!ctrl.signal.aborted) setLoad({ kind: "ready", page, opened: openDoc(page.draft.doc, "page") });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setLoad(loadError(err));
      });
    return () => ctrl.abort();
  }, [site, pageId, valid, round]);

  const reload = useCallback(() => setRound((n) => n + 1), []);
  const ready = load.kind === "ready" ? load : null;
  const page = ready?.page ?? null;
  const opened = ready?.opened ?? null;
  const backHref = valid ? `#/admin/site/paginas/${pageId}` : "#/admin/site/paginas";

  return (
    <section className="nx-editor flex flex-col gap-3">
      {!opened?.ok ? (
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 tabIndex={-1} className="text-2xl font-semibold text-ink-900 outline-none">
            {page ? T.heading(page.draft.title) : T.fallbackHeading}
          </h1>
          <a className="text-brand-800 underline underline-offset-2 hover:text-brand-950" href={backHref}>
            {T.back}
          </a>
        </header>
      ) : null}
      {!valid ? <Alert variant="error">{T.notFound}</Alert> : null}
      {valid && load.kind === "loading" ? (
        <p role="status" className="text-ink-700">
          {T.loading}
        </p>
      ) : null}
      {load.kind === "error" ? (
        <Alert variant="error" reference={load.reference} {...(load.title ? { title: load.title } : {})}>
          <p>{load.message}</p>
          {load.lines.length > 0 ? (
            <ul className="mt-1 list-disc pl-5">
              {load.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}
      {opened && !opened.ok ? (
        <Alert variant="error" title={opened.title}>
          {opened.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </Alert>
      ) : null}
      {page && opened?.ok ? (
        <PageEditor
          key={`${page.id}:${round}`}
          page={page}
          initialDoc={opened.doc}
          migrated={opened.migrated}
          backHref={backHref}
          onReload={reload}
        />
      ) : null}
    </section>
  );
}

/** Rota `#/admin/site/paginas/:id/editar` (carregada por `lazy()`). */
export default function PageEditorScreen({ params }: { params: Params }): ReactNode {
  return <EditorScreen target="page" params={params} />;
}

// ------------------------------------------------------------------ editor de uma página

interface PageEditorProps {
  page: PageDetail;
  initialDoc: Doc;
  migrated: boolean;
  backHref: string;
  onReload: () => void;
}

type SaveProblem = { message: string; lines: string[]; reference: string | undefined };

function PageEditor({ page, initialDoc, migrated, backHref, onReload }: PageEditorProps) {
  const site = useSiteApi();
  const { can, state: session } = useSession();
  const userId = session.status === "ready" ? session.me.user.id : null;
  const canEdit = can("site.pages", "edit");

  const [theme, setTheme] = useState<ThemeRef>(page.theme);
  const palette = useMemo(() => themePalette(theme.doc), [theme]);
  const model = useEditorModel(initialDoc, { palette });
  const { run } = model;
  const doc = model.state.doc;

  const [title, setTitle] = useState(page.draft.title);
  const [loginOnly, setLoginOnly] = useState(page.draft.loginOnly);
  const [savedMeta, setSavedMeta] = useState({ title: page.draft.title, loginOnly: page.draft.loginOnly });
  /** Conteúdo recuperado da cópia local: o servidor ainda não o tem, mesmo sem edição nova. */
  const [recovered, setRecovered] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveProblem, setSaveProblem] = useState<SaveProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const [width, setWidth] = useState<CanvasWidth>("desktop");

  const titleCheck = pageTitleSchema.safeParse(title);
  const titleError = titleCheck.success
    ? undefined
    : (titleCheck.error.issues[0]?.message ?? T.titleRequired);

  const content = useMemo<PageContent>(() => ({ title, loginOnly, doc }), [title, loginOnly, doc]);
  const dirty =
    model.state.dirty || recovered || title !== savedMeta.title || loginOnly !== savedMeta.loginOnly;
  const contrastProblems = useMemo(() => contrastReport(doc, palette).filter((e) => !e.ok), [doc, palette]);

  const onSaved = useCallback(
    (saved: PageContent) => {
      run({ type: "markSaved", doc: saved.doc });
      setSavedMeta({ title: saved.title, loginOnly: saved.loginOnly });
      setRecovered(false);
    },
    [run],
  );

  const autosave = useAutosave<PageContent, PageDraft>({
    storageKey: userId === null ? null : draftKey(userId, "page", page.id),
    content,
    dirty,
    initialVersion: page.version,
    serverSavedAt: page.draft.savedAt,
    themeVersionId: theme.versionId,
    toBody: pageDraftBody,
    send: (body, { keepalive }) => site.pages.saveDraft(page.id, body, { keepalive }),
    onSaved,
    onTheme: setTheme,
    contrastProblems,
    isContent: isPageContent,
    // título inválido: o servidor recusaria; o Salvar manual mostra o motivo
    enabled: canEdit && titleCheck.success,
  });

  const onRecover = useCallback(
    (copy: PageContent) => {
      // a cópia vem do `localStorage` (dado do navegador, não do servidor): além de migrar, passa
      // pela validação do esquema atual antes de chegar ao modelo e ao canvas
      const opened = openDoc(copy.doc, "page");
      const checked = opened.ok ? validateDoc(unresolve(opened.doc), { scope: "page" }) : null;
      if (!checked?.ok) {
        setNotice(T.recoveredInvalid);
        return;
      }
      run({ type: "load", doc: checked.doc });
      setTitle(copy.title);
      setLoginOnly(copy.loginOnly);
      setRecovered(true);
    },
    [run],
  );

  /** "Salvar": grava agora; conflito e contraste aparecem nos avisos do salvamento automático. */
  const save = useCallback(async (): Promise<boolean> => {
    setSaveProblem(null);
    if (!titleCheck.success) {
      setSaveProblem({ message: titleError ?? T.titleRequired, lines: [], reference: undefined });
      return false;
    }
    setSaving(true);
    try {
      await autosave.save();
      return true;
    } catch (err) {
      const handled =
        err instanceof ApiError &&
        (err.reason === "version_mismatch" ||
          err.reason === "contrast_insufficient" ||
          err.reason === "contrast_image_overlay");
      if (!handled) {
        const { message, reference } = describeError(err);
        const lines = err instanceof ApiError ? issueLines(err.issues) : [];
        setSaveProblem({ message: `${T.saveFailed} ${message}`, lines, reference });
      }
      return false;
    } finally {
      setSaving(false);
    }
  }, [autosave, titleCheck.success, titleError]);

  const preview = useCallback(async () => {
    if (canEdit && dirty && !(await save())) return;
    navigate(`/admin/site/paginas/${page.id}/previa`);
  }, [canEdit, dirty, save, page.id]);

  /** "Ir para o primeiro" bloco com contraste insuficiente: seleciona e põe o foco na moldura. */
  const goTo = useCallback(
    (path: string) => {
      let id: string | null = null;
      walkDoc(doc, (node, p) => {
        if (p === path) id = node.id;
      });
      if (id === null) return;
      run({ type: "select", id });
      const target = id;
      requestAnimationFrame(() => document.querySelector<HTMLElement>(frameSelector(target))?.focus());
    },
    [doc, run],
  );

  const headingId = useId();
  const savedLabel = autosave.savedAt === null ? null : T.saved(formatTime(autosave.savedAt));

  return (
    <EditorModelProvider model={model}>
      <EditorAnnouncer>
        <SiteFieldServices site={site}>
          <HistoryKeys>
            <header className="nx-editor-bar flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-col">
                <h1
                  id={headingId}
                  tabIndex={-1}
                  className="truncate text-2xl font-semibold text-ink-900 outline-none"
                >
                  {T.heading(title)}
                </h1>
                <a
                  className="text-sm text-brand-800 underline underline-offset-2 hover:text-brand-950"
                  href={backHref}
                >
                  {T.back}
                </a>
              </div>
              <div role="toolbar" aria-label={T.toolbar} className="flex flex-wrap items-center gap-2">
                <AutosaveIndicator autosave={autosave} />
                <HistoryButtons />
                {canEdit ? (
                  <Button onClick={() => void save()} loading={saving} title={savedLabel ?? undefined}>
                    <Save aria-hidden="true" className="size-4" />
                    {T.save}
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => void preview()} title={T.previewHint}>
                  <Eye aria-hidden="true" className="size-4" />
                  {T.preview}
                </Button>
              </div>
            </header>

            {!canEdit ? <Alert variant="info">{T.readOnly}</Alert> : null}
            {migrated ? <Alert variant="info">{T.migrated}</Alert> : null}
            {notice ? <Alert variant="warning">{notice}</Alert> : null}
            <RecoveryPrompt autosave={autosave} onRecover={onRecover} />
            <AutosaveNotices autosave={autosave} onReload={onReload} onGoTo={goTo} />
            {saveProblem ? (
              <Alert variant="error" reference={saveProblem.reference}>
                <p>{saveProblem.message}</p>
                {saveProblem.lines.length > 0 ? (
                  <ul className="mt-1 list-disc pl-5">
                    {saveProblem.lines.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                ) : null}
              </Alert>
            ) : null}

            <fieldset className="nx-editor-settings flex flex-wrap items-end gap-4 rounded-md border border-ink-300 bg-white p-3">
              <legend className="px-1 text-sm font-semibold text-ink-900">{T.pageSettings}</legend>
              <TextField
                label={T.title}
                value={title}
                required
                maxLength={120}
                error={titleError}
                disabled={!canEdit}
                onChange={(e) => setTitle(e.currentTarget.value)}
                className="min-w-64 flex-1"
              />
              <LoginOnlyField value={loginOnly} onChange={setLoginOnly} disabled={!canEdit} />
            </fieldset>

            <Workspace width={width} onWidth={setWidth} theme={theme} palette={palette} />
          </HistoryKeys>
        </SiteFieldServices>
      </EditorAnnouncer>
    </EditorModelProvider>
  );
}

function LoginOnlyField({
  value,
  onChange,
  disabled,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-10 items-start gap-2">
      <input
        id={id}
        type="checkbox"
        checked={value}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
        aria-describedby={`${id}-hint`}
        className="mt-1 size-5 accent-brand-700"
      />
      <div className="flex flex-col">
        <label htmlFor={id} className="text-sm font-medium text-ink-900">
          {T.loginOnly}
        </label>
        <p id={`${id}-hint`} className="text-sm text-ink-700">
          {T.loginOnlyHint}
        </p>
      </div>
    </div>
  );
}

/** Paleta e Estrutura, canvas e propriedades, dentro do `DndRoot` ligado ao modelo. */
function Workspace({
  width,
  onWidth,
  theme,
  palette,
}: {
  width: CanvasWidth;
  onWidth: (w: CanvasWidth) => void;
  theme: ThemeRef;
  palette: ReturnType<typeof themePalette>;
}) {
  const dnd = useEditorDnd();
  const siteName = useSiteName();
  return (
    <DndRoot {...dnd}>
      <div className="nx-editor-panels grid items-start gap-3 lg:grid-cols-[16rem_minmax(0,1fr)_20rem]">
        <aside aria-label={T.panelsLeft} className="nx-editor-panel flex flex-col gap-4">
          <BlockPalette />
          <StructurePanel />
        </aside>
        <div className="flex min-w-0 flex-col gap-2">
          <CanvasWidthPicker value={width} onChange={onWidth} />
          <Canvas width={width} theme={theme.doc} siteName={siteName} className="nx-editor-canvas" />
        </div>
        <aside aria-label={T.panelsRight} className="nx-editor-panel">
          <PropertiesPanel palette={palette} />
        </aside>
      </div>
    </DndRoot>
  );
}

/** Desfazer e Refazer (botões); o resultado vai para a região `aria-live` do editor. */
function HistoryButtons() {
  const { state, run } = useEditor();
  const announce = useAnnounce();
  const apply = (type: "undo" | "redo") => {
    const r = run({ type });
    announce(r.ok ? (type === "undo" ? T.undone : T.redone) : r.message);
  };
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => apply("undo")}
        disabled={state.history.past.length === 0}
        title={T.undoHint}
      >
        <Undo2 aria-hidden="true" className="size-4" />
        {T.undo}
      </Button>
      <Button
        variant="secondary"
        onClick={() => apply("redo")}
        disabled={state.history.future.length === 0}
        title={T.redoHint}
      >
        <Redo2 aria-hidden="true" className="size-4" />
        {T.redo}
      </Button>
    </>
  );
}

/** Ctrl+Z, Ctrl+Shift+Z e Ctrl+Y em qualquer ponto do editor fora dos campos de texto. */
function HistoryKeys({ children }: { children: ReactNode }) {
  const { run } = useEditor();
  const announce = useAnnounce();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const type = historyKey(event);
    if (!type) return;
    event.preventDefault();
    const r = run({ type });
    announce(r.ok ? (type === "undo" ? T.undone : T.redone) : r.message);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: só repassa os atalhos dos controles internos
    <div className="flex flex-col gap-3" onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

/** Nome do site para o bloco `SiteLogo` (o mesmo de `/public/site`); sem ele, só o símbolo. */
function useSiteName(): string {
  const { api } = useSession();
  const [name, setName] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    api
      .get("/public/site", siteNameSchema, { signal: ctrl.signal })
      .then((r) => {
        if (!ctrl.signal.aborted) setName(r.name);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [api]);
  return name;
}

const siteNameSchema = {
  parse(value: unknown): { name: string } {
    const name = (value as { name?: unknown } | null)?.name;
    return { name: typeof name === "string" ? name.trim() : "" };
  },
};
