import { formatTime } from "@nexhub/shared/i18n/format";
import { directoryCategoryListSchema } from "@nexhub/shared/schemas/directory";
import { type GlobalDraft, type PageDraft, pageTitleSchema } from "@nexhub/shared/schemas/site";
import { type Doc, validateDoc, walkDoc } from "@nexhub/shared/site/doc";
import { contrastReport } from "@nexhub/shared/site/style/contrast";
import { themePalette } from "@nexhub/shared/site/theme";
import { find } from "@nexhub/shared/site/tree";
import { Eye, Redo2, Save, Undo2 } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { navigate, type Params } from "../../../../router/index.ts";
import { Alert } from "../../../../ui/Alert.tsx";
import { Button } from "../../../../ui/Button.tsx";
import { TextField } from "../../../../ui/TextField.tsx";
import { ApiError, describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import {
  type DocWarningDto,
  type DraftSaved,
  type GlobalDetail,
  type PageDetail,
  type SiteApi,
  type ThemeRef,
  useSiteApi,
} from "../api.ts";
import { LAYOUT_PATH, type LayoutTarget } from "../layout/parts.ts";
import { issueLines } from "../pages/labels.ts";
import { unresolve } from "../unresolve.ts";
import {
  AutosaveIndicator,
  AutosaveNotices,
  draftKey,
  RecoveryPrompt,
  useAutosave,
} from "./autosave/index.ts";
import { AUTOSAVE_TEXT } from "./autosave/messages.ts";
import { type AutosaveRequest, refusedBlock } from "./autosave/useAutosave.ts";
import { Canvas, type CanvasWidth, CanvasWidthPicker } from "./canvas/index.ts";
import { frameSelector } from "./canvas/NodeFrame.tsx";
import { useEditorDnd } from "./canvas/useEditorDnd.ts";
import { DndRoot } from "./dnd/index.ts";
import { type FieldServices, FieldServicesProvider, fieldServicesFrom } from "./fields/services.tsx";
import { EDITOR_TEXT, type EditorText, editorText } from "./i18n.ts";
import { EditorModelProvider, useEditor, useEditorModel } from "./model/index.ts";
import { type OpenedDoc, openDoc } from "./open.ts";
import { BlockPalette } from "./palette/index.ts";
import { PropertiesPanel } from "./properties/index.ts";
import { EditorAnnouncer, useAnnounce } from "./structure/Announcer.tsx";
import { nodeLabel, nodeSummary } from "./structure/announce.ts";
import { StructurePanel } from "./structure/StructurePanel.tsx";
import "./editor.css";

/**
 * Construtor visual (T090; research R22, R25; FR-006 a FR-013, FR-017a, FR-018, FR-043): a tela
 * que junta o modelo (`useEditorModel`), o canvas com o `renderDoc` do site, a paleta, a Estrutura,
 * o painel de propriedades, o salvamento automático com a cópia local e o acesso à
 * pré-visualização. Carregada sob demanda (`lazy()` em `site/index.ts`): o dnd-kit e o ProseMirror
 * só são baixados quando alguém abre o editor.
 *
 * - **Alvo** (`target`): `page` (`#/admin/site/paginas/:id/editar`), `header` e `footer` (T117,
 *   `layout/`). O que muda por alvo fica num `EditorSource`; cabeçalho e rodapé não têm título nem
 *   "somente com login", e quem só pode vê-los abre o editor em modo de leitura. Seções salvas e
 *   modelos (US7, T165) entram como novos alvos.
 * - **Ao abrir** (FR-013): o rascunho chega migrado do servidor e passa de novo por `openDoc`
 *   (também a cópia local recuperada). Tipo numa versão mais nova que a conhecida recusa a edição
 *   com mensagem; a conversão só é gravada no próximo salvamento.
 * - **Conteúdo salvo**: título, "somente com login" e documento (`PUT …/draft`). O "Salvar" grava
 *   na hora (`autosave: false`); o salvamento automático cuida do resto (30 s, ao sair).
 * - **Desfazer/Refazer**: botões e Ctrl+Z, Ctrl+Shift+Z e Ctrl+Y fora dos campos de texto (que
 *   têm o próprio desfazer).
 * - **Pré-visualizar** salva antes o que estiver pendente e abre a pré-visualização da página
 *   (T091), que guarda o `draftRev` para publicar. Alterações recuperadas sobre a versão de outra
 *   pessoa só são gravadas pelo "Salvar": até lá, "Pré-visualizar" pede para salvar antes.
 */

const T = EDITOR_TEXT;

/** Alvos do editor. */
export type EditorTarget = "page" | LayoutTarget;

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

/** Conteúdo em edição: o de uma página, ou só o documento (cabeçalho e rodapé). */
type EditorContent = { doc: Doc } & Partial<PageContent>;
type SaveRequest = AutosaveRequest<EditorContent>;

/** JSON com as chaves em ordem, para comparar documentos montados em lugares diferentes. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );
}

/**
 * Ids dos blocos com link para página indisponível. O aviso traz o caminho, que deixa de valer
 * quando algo é movido; o id acompanha o bloco.
 */
function brokenLinkIds(doc: Doc, warnings: readonly DocWarningDto[]): string[] {
  const paths = new Set(warnings.filter((w) => w.kind === "broken_link").map((w) => w.path));
  const ids: string[] = [];
  walkDoc(doc, (node, path) => {
    if (paths.has(path)) ids.push(node.id);
  });
  return ids;
}

/** O que muda conforme o alvo do editor. */
interface EditorSource {
  target: EditorTarget;
  storageId: number | string;
  resource: "site.pages" | "site.layout";
  text: EditorText;
  /** Título e "somente com login"; `null` no cabeçalho e no rodapé. */
  meta: { title: string; loginOnly: boolean } | null;
  rawDoc: Doc;
  warnings: DocWarningDto[];
  version: number;
  savedAt: string | undefined;
  theme: ThemeRef;
  previewPath: string;
  isContent: (value: unknown) => value is EditorContent;
  toBody: (req: SaveRequest) => PageDraft | GlobalDraft;
  send: (body: PageDraft | GlobalDraft, opts: { keepalive: boolean }) => Promise<DraftSaved>;
}

function pageSource(site: SiteApi, page: PageDetail): EditorSource {
  return {
    target: "page",
    storageId: page.id,
    resource: "site.pages",
    text: T,
    meta: { title: page.draft.title, loginOnly: page.draft.loginOnly },
    rawDoc: page.draft.doc,
    warnings: page.warnings,
    version: page.version,
    savedAt: page.draft.savedAt,
    theme: page.theme,
    previewPath: `/admin/site/paginas/${page.id}/previa`,
    isContent: isPageContent,
    toBody: (req) => pageDraftBody({ ...req, content: req.content as PageContent }),
    send: (body, opts) => site.pages.saveDraft(page.id, body as PageDraft, opts),
  };
}

function layoutSource(site: SiteApi, target: LayoutTarget, detail: GlobalDetail): EditorSource {
  if (!detail.theme)
    throw new ApiError({ status: 200, code: "bad_response", message: "Resposta inesperada do servidor." });
  const rawDoc = detail.draft.doc as Doc;
  const saved = canonical(unresolve(rawDoc.nodes));
  return {
    target,
    storageId: target,
    resource: "site.layout",
    text: editorText(target),
    meta: null,
    rawDoc,
    warnings: detail.warnings,
    version: detail.version,
    // a leitura dos globais não traz a hora do rascunho
    savedAt: undefined,
    theme: detail.theme,
    previewPath: `${LAYOUT_PATH[target]}/previa`,
    // sem a hora, a cópia que já chegou ao servidor (ao fechar a aba) é reconhecida pelo conteúdo
    isContent: (v): v is EditorContent =>
      isObject(v) &&
      isObject(v.doc) &&
      Array.isArray(v.doc.nodes) &&
      canonical(unresolve(v.doc.nodes)) !== saved,
    toBody: (req) => ({
      doc: unresolve(req.content.doc) as unknown as GlobalDraft["doc"],
      version: req.version,
      autosave: req.autosave,
      ...(req.themeVersionId !== undefined ? { themeVersionId: req.themeVersionId } : {}),
    }),
    send: (body, opts) => site.globals.saveDraft(target, body as GlobalDraft, opts),
  };
}

/**
 * Páginas e imagens são de `site.pages`: sem a permissão, o servidor recusaria (e auditaria) cada
 * busca dos campos, então a recusa já sai daqui.
 */
function withoutPages(services: FieldServices, canView: boolean, canUpload: boolean): FieldServices {
  const refuse = () =>
    Promise.reject(
      new ApiError({ status: 403, code: "forbidden", message: "Seu perfil não pode enviar imagens." }),
    );
  return {
    ...services,
    ...(canView ? {} : { pagesDenied: true, pageOptions: refuse, listImages: refuse, getImage: refuse }),
    ...(canView && canUpload ? {} : { uploadImage: refuse }),
  };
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
  | { kind: "ready"; source: EditorSource; opened: OpenedDoc }
  | { kind: "error"; title?: string; message: string; lines: string[]; reference: string | undefined };

/** Falha ao abrir: o servidor recusa a edição de um tipo mais novo com `content_invalid`. */
function loadError(err: unknown, T: EditorText): Extract<Load, { kind: "error" }> {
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
  const valid = target !== "page" || (Number.isInteger(pageId) && pageId > 0);
  const text = editorText(target);
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  /** Recarregar (depois de um conflito): busca de novo e remonta o editor. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    void round; // só dispara a nova busca
    if (!valid) return;
    const ctrl = new AbortController();
    setLoad({ kind: "loading" });
    const opts = { signal: ctrl.signal };
    const read =
      target === "page"
        ? site.pages.get(pageId, opts).then((page) => pageSource(site, page))
        : site.globals.get(target, opts).then((detail) => layoutSource(site, target, detail));
    read
      .then((source) => {
        if (!ctrl.signal.aborted) setLoad({ kind: "ready", source, opened: openDoc(source.rawDoc, target) });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setLoad(loadError(err, editorText(target)));
      });
    return () => ctrl.abort();
  }, [site, target, pageId, valid, round]);

  const reload = useCallback(() => setRound((n) => n + 1), []);
  const screen = useRef<HTMLElement>(null);
  // o botão "Recarregar" some com o editor: o foco vai para o título da tela recarregada
  useEffect(() => {
    if (round > 0 && load.kind !== "loading") screen.current?.querySelector("h1")?.focus();
  }, [round, load.kind]);
  const ready = load.kind === "ready" ? load : null;
  const source = ready?.source ?? null;
  const opened = ready?.opened ?? null;
  const backHref =
    target !== "page"
      ? "#/admin/site/layout"
      : valid
        ? `#/admin/site/paginas/${pageId}`
        : "#/admin/site/paginas";

  return (
    <section ref={screen} className="nx-editor flex flex-col gap-3">
      {!opened?.ok ? (
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 tabIndex={-1} className="text-2xl font-semibold text-ink-900 outline-none">
            {source?.meta ? text.heading(source.meta.title) : text.fallbackHeading}
          </h1>
          <a className="text-brand-800 underline underline-offset-2 hover:text-brand-950" href={backHref}>
            {text.back}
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
      {source && opened?.ok ? (
        <DocEditor
          key={`${source.target}:${source.storageId}:${round}`}
          source={source}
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

// ------------------------------------------------------------------ editor de um documento

interface DocEditorProps {
  source: EditorSource;
  initialDoc: Doc;
  migrated: boolean;
  backHref: string;
  onReload: () => void;
}

type SaveProblem = {
  variant?: "warning";
  message: string;
  lines: string[];
  reference: string | undefined;
  /** Bloco recusado pelo servidor, para "Ir para o bloco". */
  nodeId?: string | undefined;
};

/** Id do nó num caminho (`nodes[0].children[1]`). */
function nodeIdAt(doc: Doc, path: string): string | undefined {
  let id: string | undefined;
  walkDoc(doc, (node, p) => {
    if (p === path) id = node.id;
  });
  return id;
}

function DocEditor({ source, initialDoc, migrated, backHref, onReload }: DocEditorProps) {
  const { target, text: T, meta } = source;
  const site = useSiteApi();
  const { api, can, state: session } = useSession();
  const userId = session.status === "ready" ? session.me.user.id : null;
  const canEdit = can(source.resource, "edit");
  // quem só pode ver o layout também abre o editor: sem controles de edição nem cópia local
  const readOnly = meta === null && !canEdit;
  const seesPages = can("site.pages", "view");
  const uploads = can("site.pages", "edit");
  const seesDirectory = can("directory.entries", "view");
  /** Cresce a cada "Ir para o bloco": os campos buscam de novo o que pode ter mudado no servidor. */
  const [fieldReload, setFieldReload] = useState(0);
  const services = useMemo(() => {
    void fieldReload;
    const base = fieldServicesFrom(site);
    if (seesDirectory)
      base.directoryCategories = async (signal) =>
        (await api.get("/directory/categories", directoryCategoryListSchema, signal ? { signal } : undefined))
          .items;
    return target === "page" ? base : withoutPages(base, seesPages, uploads);
  }, [api, site, target, seesPages, uploads, seesDirectory, fieldReload]);

  const [theme, setTheme] = useState<ThemeRef>(source.theme);
  const palette = useMemo(() => themePalette(theme.doc), [theme]);
  /**
   * Com uma recuperação por decidir, a edição nova não teria cópia local, e salvá-la apagaria a
   * cópia oferecida: primeiro a pessoa recupera ou descarta (como no menu).
   */
  const [deciding, setDeciding] = useState(false);
  const model = useEditorModel(initialDoc, { palette, readOnly: readOnly || deciding });
  const { run } = model;
  const doc = model.state.doc;

  const [title, setTitle] = useState(meta?.title ?? "");
  const [loginOnly, setLoginOnly] = useState(meta?.loginOnly ?? false);
  const [savedMeta, setSavedMeta] = useState({ title, loginOnly });
  /** Conteúdo recuperado da cópia local: o servidor ainda não o tem, mesmo sem edição nova. */
  const [recovered, setRecovered] = useState(false);
  const [brokenLinks, setBrokenLinks] = useState(() => brokenLinkIds(initialDoc, source.warnings));
  const [notice, setNotice] = useState<string | null>(null);
  const [saveProblem, setSaveProblem] = useState<SaveProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const [width, setWidth] = useState<CanvasWidth>("desktop");

  const titleCheck = pageTitleSchema.safeParse(title);
  const titleOk = meta === null || titleCheck.success;
  const titleError = titleCheck.success
    ? undefined
    : (titleCheck.error.issues[0]?.message ?? T.titleRequired);

  const isPage = meta !== null;
  const content = useMemo<EditorContent>(
    () => (isPage ? { title, loginOnly, doc } : { doc }),
    [isPage, title, loginOnly, doc],
  );
  const dirty =
    model.state.dirty || recovered || title !== savedMeta.title || loginOnly !== savedMeta.loginOnly;
  const contrastProblems = useMemo(() => contrastReport(doc, palette).filter((e) => !e.ok), [doc, palette]);

  /** Último documento enviado: os caminhos de uma recusa são dele, e não do que se editou depois. */
  const sentDoc = useRef<Doc>(doc);
  const send = useCallback<typeof source.send>(
    (body, opts) => {
      sentDoc.current = body.doc as unknown as Doc;
      return source.send(body, opts);
    },
    [source],
  );

  const onSaved = useCallback(
    (saved: EditorContent, result: DraftSaved) => {
      setSaveProblem(null);
      setBrokenLinks(brokenLinkIds(saved.doc, result.warnings));
      run({ type: "markSaved", doc: saved.doc });
      setSavedMeta({ title: saved.title ?? "", loginOnly: saved.loginOnly ?? false });
      setRecovered(false);
    },
    [run],
  );

  const autosave = useAutosave<EditorContent, PageDraft | GlobalDraft>({
    storageKey: userId === null || readOnly ? null : draftKey(userId, target, source.storageId),
    content,
    dirty,
    initialVersion: source.version,
    serverSavedAt: source.savedAt,
    themeVersionId: theme.versionId,
    toBody: source.toBody,
    send,
    onSaved,
    onTheme: setTheme,
    contrastProblems,
    isContent: source.isContent,
    // título inválido: o servidor recusaria; o Salvar manual mostra o motivo
    enabled: canEdit && titleOk,
  });
  const { discardRecovery } = autosave;
  if (deciding !== (autosave.recovery !== null)) setDeciding(!deciding);

  // os botões da oferta somem com a decisão: o foco vai para o título
  const heading = useRef<HTMLHeadingElement>(null);
  const wasDeciding = useRef(false);
  useEffect(() => {
    if (wasDeciding.current && !deciding) heading.current?.focus();
    wasDeciding.current = deciding;
  }, [deciding]);

  const onRecover = useCallback(
    (copy: EditorContent) => {
      // a cópia vem do `localStorage` (dado do navegador, não do servidor): além de migrar, passa
      // pela validação do esquema atual antes de chegar ao modelo e ao canvas
      const opened = openDoc(copy.doc, target);
      const checked = opened.ok ? validateDoc(unresolve(opened.doc), { scope: target }) : null;
      if (!checked?.ok) {
        discardRecovery();
        setNotice(T.recoveredInvalid);
        return;
      }
      run({ type: "load", doc: checked.doc });
      setTitle(copy.title ?? "");
      setLoginOnly(copy.loginOnly ?? false);
      setRecovered(true);
    },
    [run, target, T, discardRecovery],
  );

  /** "Salvar": grava agora; conflito e contraste aparecem nos avisos do salvamento automático. */
  const save = useCallback(async (): Promise<boolean> => {
    setSaveProblem(null);
    if (!titleOk) {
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
        // o id, e não o caminho: o aviso fica na tela enquanto se edita
        const block = refusedBlock(err);
        const nodeId = block && nodeIdAt(sentDoc.current, block.path);
        setSaveProblem({ message: `${T.saveFailed} ${message}`, lines, reference, nodeId });
      }
      return false;
    } finally {
      setSaving(false);
    }
  }, [autosave, titleOk, titleError, T]);

  const awaitingConfirm = autosave.problem?.kind === "confirm";
  const preview = useCallback(async () => {
    // substituir o que outra pessoa salvou só com o clique em Salvar, como diz o aviso
    if (canEdit && dirty && awaitingConfirm) {
      setSaveProblem({
        variant: "warning",
        message: T.confirmBeforePreview,
        lines: [],
        reference: undefined,
      });
      return;
    }
    if (canEdit && dirty && !(await save())) return;
    navigate(source.previewPath);
  }, [canEdit, dirty, awaitingConfirm, save, source.previewPath, T]);

  const goToNode = useCallback(
    (id: string) => {
      run({ type: "select", id });
      setFieldReload((n) => n + 1);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(frameSelector(id))?.focus());
    },
    [run],
  );

  /** Bloco com contraste insuficiente ou recusado: seleciona e põe o foco na moldura. */
  const goTo = useCallback(
    (path: string) => {
      const id = nodeIdAt(doc, path);
      if (id !== undefined) goToNode(id);
    },
    [doc, goToNode],
  );

  const headingId = useId();
  const savedLabel = autosave.savedAt === null ? null : T.saved(formatTime(autosave.savedAt));

  return (
    <EditorModelProvider model={model}>
      <EditorAnnouncer>
        <FieldServicesProvider services={services}>
          <HistoryKeys>
            <header className="nx-editor-bar flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-col">
                <h1
                  ref={heading}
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
                {readOnly ? null : (
                  <>
                    <AutosaveIndicator autosave={autosave} />
                    <HistoryButtons />
                  </>
                )}
                {canEdit ? (
                  <Button
                    onClick={() => void save()}
                    loading={saving}
                    disabled={deciding}
                    title={savedLabel ?? undefined}
                  >
                    <Save aria-hidden="true" className="size-4" />
                    {T.save}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  onClick={() => void preview()}
                  title={readOnly ? undefined : T.previewHint}
                >
                  <Eye aria-hidden="true" className="size-4" />
                  {T.preview}
                </Button>
              </div>
            </header>

            {!canEdit ? <Alert variant="info">{T.readOnly}</Alert> : null}
            {!isPage && canEdit && !seesPages ? <Alert variant="info">{T.noPages}</Alert> : null}
            {migrated ? <Alert variant="info">{T.migrated}</Alert> : null}
            {notice ? <Alert variant="warning">{notice}</Alert> : null}
            <RecoveryPrompt autosave={autosave} onRecover={onRecover} />
            {deciding ? <p className="text-sm text-ink-900">{T.decideRecovery}</p> : null}
            <AutosaveNotices
              autosave={autosave}
              onReload={onReload}
              onGoTo={goTo}
              {...(T.conflict ? { conflictText: T.conflict } : {})}
            />
            {saveProblem ? (
              <Alert variant={saveProblem.variant ?? "error"} reference={saveProblem.reference}>
                <p>{saveProblem.message}</p>
                {saveProblem.lines.length > 0 ? (
                  <ul className="mt-1 list-disc pl-5">
                    {saveProblem.lines.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                ) : null}
                <GoToBlock id={saveProblem.nodeId} onGoTo={goToNode} />
              </Alert>
            ) : null}

            <BrokenLinks ids={brokenLinks} onGoTo={goToNode} />
            {isPage ? (
              <fieldset className="nx-editor-settings flex flex-wrap items-end gap-4 rounded-md border border-ink-300 bg-white p-3">
                <legend className="px-1 text-sm font-semibold text-ink-900">{T.pageSettings}</legend>
                <TextField
                  label={T.title}
                  value={title}
                  required
                  maxLength={120}
                  error={titleError}
                  disabled={!canEdit}
                  readOnly={deciding}
                  onChange={(e) => setTitle(e.currentTarget.value)}
                  className="min-w-64 flex-1"
                />
                <LoginOnlyField value={loginOnly} onChange={setLoginOnly} disabled={!canEdit || deciding} />
              </fieldset>
            ) : null}

            <Workspace width={width} onWidth={setWidth} theme={theme} palette={palette} />
          </HistoryKeys>
        </FieldServicesProvider>
      </EditorAnnouncer>
    </EditorModelProvider>
  );
}

/** "Ir para o bloco" recusado ao salvar; some se o bloco foi excluído. */
function GoToBlock({ id, onGoTo }: { id: string | undefined; onGoTo: (id: string) => void }) {
  const { state } = useEditor();
  if (id === undefined || !find(state.doc, id)) return null;
  return (
    <Button variant="secondary" className="mt-2" onClick={() => onGoTo(id)}>
      {AUTOSAVE_TEXT.goToBlock}
    </Button>
  );
}

/** Blocos com link para página indisponível (FR-024a), segundo a última resposta do servidor. */
function BrokenLinks({ ids, onGoTo }: { ids: string[]; onGoTo: (id: string) => void }) {
  const { state } = useEditor();
  const nodes = ids.flatMap((id) => find(state.doc, id)?.node ?? []);
  if (nodes.length === 0) return null;
  return (
    <Alert variant="warning" title={T.brokenLinks}>
      <p>{T.brokenLinksBody}</p>
      <ul className="mt-1 list-disc pl-5">
        {nodes.map((node) => {
          const summary = nodeSummary(node);
          return (
            <li key={node.id}>
              <button
                type="button"
                className="min-h-6 min-w-6 font-medium underline underline-offset-2"
                onClick={() => onGoTo(node.id)}
              >
                {summary ? `${nodeLabel(node.type)} “${summary}”` : nodeLabel(node.type)}
              </button>
            </li>
          );
        })}
      </ul>
    </Alert>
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
  const { state, readOnly } = useEditor();
  const dnd = useEditorDnd();
  const siteName = useSiteName();
  return (
    <DndRoot {...dnd}>
      <div className="nx-editor-panels grid items-start gap-3 lg:grid-cols-[16rem_minmax(0,1fr)_20rem]">
        <aside
          aria-label={readOnly ? T.panelsLeftReadOnly : T.panelsLeft}
          className="nx-editor-panel flex flex-col gap-4"
        >
          {readOnly ? null : <BlockPalette onlyPermitted={state.doc.scope !== "page"} />}
          <StructurePanel />
        </aside>
        <div className="flex min-w-0 flex-col gap-2">
          <CanvasWidthPicker value={width} onChange={onWidth} />
          <Canvas width={width} theme={theme.doc} siteName={siteName} className="nx-editor-canvas" />
        </div>
        {readOnly ? null : (
          <aside aria-label={T.panelsRight} className="nx-editor-panel">
            <PropertiesPanel palette={palette} />
          </aside>
        )}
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
