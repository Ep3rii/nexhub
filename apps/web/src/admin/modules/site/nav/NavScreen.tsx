import { formatDateTime } from "@nexhub/shared/i18n/format";
import type { GlobalDraft } from "@nexhub/shared/schemas/site";
import { countNavItems, isNavGroup, NAV_LIMITS, type NavDoc, type NavItem } from "@nexhub/shared/site/nav";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Eye, Plus, Save, Trash2 } from "lucide-react";
import { type KeyboardEvent, useCallback, useId, useMemo, useRef, useState } from "react";
import { navigate } from "../../../../router/index.ts";
import { Alert, Button, ConfirmDialog, useToast } from "../../../../ui/index.ts";
import { ApiError, describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { Loading, ProblemAlert, useLoad } from "../../common.tsx";
import { type GlobalDetail, type PageOption, useSiteApi } from "../api.ts";
import {
  AutosaveIndicator,
  AutosaveNotices,
  draftKey,
  RecoveryPrompt,
  useAutosave,
} from "../editor/autosave/index.ts";
import { FieldServicesProvider, fieldServicesFrom } from "../editor/fields/services.tsx";
import type { MoveDirection } from "../editor/model/move-commands.ts";
import { matchStructureKey, STRUCTURE_KEYMAP } from "../editor/structure/keymap.ts";
import { issueLines } from "../pages/labels.ts";
import { forgetPreviewedRev, usePreviewedRev } from "../preview/previewed-rev.ts";
import { type TreeItem, TreeView, type TreeViewHandle } from "../shared/TreeView.tsx";
import { AddItemDialog, ItemFields, type NewKind } from "./ItemForm.tsx";
import {
  addItem,
  findItem,
  incompleteItems,
  itemName,
  moveItem,
  NAV_FULL,
  openNav,
  removeItem,
  replaceItem,
  unavailablePages,
} from "./nav-model.ts";

/**
 * Editor do menu do site (T116; FR-023, FR-024; US3): `#/admin/site/menu`.
 *
 * - A árvore (`TreeView`) mostra os itens; Alt+↑/↓ mudam a ordem e Alt+→/← o nível, com botões
 *   iguais no painel do item. O foco fica no item movido, e o resultado ou o motivo da recusa
 *   aparece (e é anunciado) na linha de mensagens.
 * - O rascunho usa o salvamento automático e a cópia local do editor de páginas (`useAutosave`).
 *   Um item incompleto pausa o salvamento (o servidor o recusaria) e a tela diz qual é; a edição
 *   continua na tela e na cópia local.
 * - O aviso de página indisponível fica preso à página de destino, não à posição: os caminhos da
 *   última resposta deixam de valer quando algo é movido.
 * - "Publicar" envia o `draftRev` pré-visualizado. Quem não tem `site.pages: view` não consegue
 *   pré-visualizar (o servidor recusa) e publica o rascunho que está na tela.
 *
 * As permissões na tela só escondem controles; quem decide é o servidor.
 */

const UNAVAILABLE = "aponta para uma página indisponível";
const CONFLICT =
  "Outra pessoa (ou outra aba) salvou o menu. Recarregue para ver a versão atual; suas alterações ficam guardadas neste navegador.";

const MOVE_ICONS: Record<MoveDirection, typeof ArrowUp> = {
  moveUp: ArrowUp,
  moveDown: ArrowDown,
  indent: ArrowRight,
  outdent: ArrowLeft,
};

type NavTreeItem = TreeItem & { note: string; broken: boolean; children?: NavTreeItem[] };

function toTree(items: readonly NavItem[], unavailable: ReadonlySet<number>): NavTreeItem[] {
  return items.map((i) => {
    const base = { id: i.id, label: itemName(i) };
    if (!isNavGroup(i))
      return {
        ...base,
        note: i.link.kind === "url" ? "(link externo)" : "",
        broken: i.link.kind === "page" && unavailable.has(i.link.pageId),
      };
    return {
      ...base,
      note: i.children.length === 0 ? "(grupo vazio)" : "(grupo)",
      broken: false,
      children: toTree(i.children, unavailable),
    };
  });
}

export default function NavScreen() {
  const heading = useRef<HTMLHeadingElement>(null);
  const [round, setRound] = useState(0);
  const reload = useCallback(() => {
    setRound((n) => n + 1);
    // o botão que pediu a recarga some com o editor: o foco vai para o título
    heading.current?.focus();
  }, []);
  return (
    <section className="flex flex-col gap-4">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold text-ink-900 outline-none">
        Menu do site
      </h1>
      <NavLoader key={round} onReload={reload} />
    </section>
  );
}

function NavLoader({ onReload }: { onReload: () => void }) {
  const site = useSiteApi();
  const nav = useLoad(useCallback(() => site.globals.get("nav"), [site]));
  const doc = useMemo(() => (nav.data ? openNav(nav.data.draft.doc) : null), [nav.data]);
  return (
    <>
      <ProblemAlert problem={nav.problem} />
      {!nav.data && nav.busy ? <Loading /> : null}
      {nav.data && !doc ? <Alert variant="error">Não foi possível abrir o rascunho do menu.</Alert> : null}
      {nav.data && doc ? <NavEditor detail={nav.data} initialDoc={doc} onReload={onReload} /> : null}
    </>
  );
}

interface Problem {
  variant: "error" | "warning";
  title: string;
  message: string;
  lines: string[];
  reference?: string | undefined;
  reload?: boolean;
}

function problemOf(title: string, err: unknown): Problem {
  const { message, reference } = describeError(err);
  const lines = err instanceof ApiError ? issueLines(err.issues) : [];
  return { variant: "error", title, message, lines, reference };
}

interface NavEditorProps {
  detail: GlobalDetail;
  initialDoc: NavDoc;
  onReload: () => void;
}

function NavEditor({ detail, initialDoc, onReload }: NavEditorProps) {
  const site = useSiteApi();
  const toast = useToast();
  const { can, state: session } = useSession();
  const userId = session.status === "ready" ? session.me.user.id : null;
  const canEdit = can("site.navigation", "edit");
  const canPublish = can("site.navigation", "publish");
  // sem ver páginas, o servidor recusa (e audita) tanto a prévia quanto o seletor de páginas
  const canPreview = can("site.pages", "view");
  const hintId = useId();

  const [doc, setDoc] = useState(initialDoc);
  const [savedDoc, setSavedDoc] = useState(initialDoc);
  const [rev, setRev] = useState(detail.draft.rev);
  const [unavailable, setUnavailable] = useState<ReadonlySet<number>>(() =>
    unavailablePages(initialDoc, detail.warnings),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState<NewKind | null>(null);
  const [removing, setRemoving] = useState<NavItem | null>(null);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<"save" | "publish" | null>(null);
  const tree = useRef<TreeViewHandle>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  const dirty = useMemo(() => JSON.stringify(doc) !== JSON.stringify(savedDoc), [doc, savedDoc]);
  const incomplete = useMemo(() => incompleteItems(doc), [doc]);
  const total = countNavItems(doc);
  const selected = findItem(doc, selectedId);

  /** Mensagem visível e anunciada; repetida, troca um espaço no fim para ser lida de novo. */
  const say = (text: string) => setMessage((m) => (m === text ? `${text} ` : text));

  // páginas já listadas pelo seletor: título para o texto do item e situação para o aviso
  const pages = useRef(new Map<number, PageOption>());
  const services = useMemo(() => {
    const base = fieldServicesFrom(site);
    const pageOptions = async (q: string, signal?: AbortSignal) => {
      const items = await base.pageOptions(q, signal);
      for (const p of items) pages.current.set(p.id, p);
      return items;
    };
    return { ...base, pageOptions };
  }, [site]);

  const autosave = useAutosave<NavDoc, GlobalDraft>({
    storageKey: canEdit && userId !== null ? draftKey(userId, "nav", "nav") : null,
    content: doc,
    dirty,
    initialVersion: detail.version,
    toBody: (r) => ({
      doc: r.content as unknown as GlobalDraft["doc"],
      version: r.version,
      autosave: r.autosave,
    }),
    send: (body, { keepalive }) => site.globals.saveDraft("nav", body, { keepalive }),
    onSaved: (content, result) => {
      setSavedDoc(content);
      setRev(result.rev);
      // a falha de um Salvar ou Publicar anterior não vale mais
      setProblem(null);
      const broken = unavailablePages(content, result.warnings);
      // páginas escolhidas depois do envio ainda não passaram pelo servidor: fica o que se sabe
      const sent = new Set(
        content.items
          .flatMap((i) => (isNavGroup(i) ? i.children : [i]))
          .map((l) => (l.link.kind === "page" ? l.link.pageId : null)),
      );
      setUnavailable((prev) => new Set([...broken, ...[...prev].filter((id) => !sent.has(id))]));
    },
    isContent: (v): v is NavDoc => openNav(v) !== null,
    enabled: canEdit && incomplete.length === 0,
  });
  // com uma recuperação por decidir, a edição nova não teria cópia local, e salvá-la apagaria a
  // cópia oferecida: primeiro a pessoa recupera ou descarta
  const deciding = autosave.recovery !== null;
  const editable = canEdit && busy !== "publish" && !deciding;
  const treeItems = useMemo(() => toTree(doc.items, unavailable), [doc, unavailable]);

  // ---------------------------------------------------------------- edição

  /** Situação da página recém-escolhida, sem esperar o próximo salvamento (FR-024). */
  function notePage(item: NavItem) {
    if (isNavGroup(item) || item.link.kind !== "page") return;
    const page = pages.current.get(item.link.pageId);
    if (!page) return;
    const broken = page.status === "draft" || page.status === "unpublished";
    setUnavailable((prev) => {
      const next = new Set(prev);
      if (broken) next.add(page.id);
      else next.delete(page.id);
      return next;
    });
  }

  function openAdd(kind: NewKind) {
    if (total >= NAV_LIMITS.items) say(NAV_FULL);
    else setAdding(kind);
  }

  function add(item: NavItem, groupId: string | null): string | null {
    const r = addItem(doc, item, groupId);
    if (!r.ok) return r.message;
    setDoc(r.doc);
    notePage(item);
    setSelectedId(item.id);
    setAdding(null);
    say(r.message);
    return null;
  }

  function change(next: NavItem) {
    setDoc((d) => replaceItem(d, next));
    // só quando o destino muda: ao digitar o texto, vale a resposta do servidor, mais nova que a lista
    const before = findItem(doc, next.id)?.item;
    if (!isNavGroup(next) && before && !isNavGroup(before) && before.link !== next.link) notePage(next);
  }

  function move(id: string, direction: MoveDirection) {
    const r = moveItem(doc, id, direction);
    if (r.ok) setDoc(r.doc);
    say(r.message);
    goTo(id);
  }

  function goTo(id: string) {
    setSelectedId(id);
    tree.current?.focus(id);
  }

  function remove(item: NavItem) {
    const r = removeItem(doc, item.id);
    setDoc(r.doc);
    setSelectedId(r.focusId);
    setRemoving(null);
    say(`“${itemName(item)}” removido do menu.`);
    // depois de o diálogo fechar (ele prende o foco enquanto está aberto)
    setTimeout(() => {
      if (r.focusId !== null) tree.current?.focus(r.focusId);
      else addButton.current?.focus();
    }, 0);
  }

  function onItemKeyDown(event: KeyboardEvent<HTMLElement>, item: NavTreeItem): boolean {
    const direction = editable ? matchStructureKey(event) : null;
    if (!direction) return false;
    move(item.id, direction);
    return true;
  }

  // ---------------------------------------------------------------- salvar e publicar

  async function save(): Promise<boolean> {
    setProblem(null);
    if (!dirty) {
      say("Não há alterações para salvar.");
      return true;
    }
    if (incomplete.length > 0) {
      say("O menu não foi salvo: complete os itens indicados.");
      return false;
    }
    setBusy("save");
    try {
      await autosave.save();
      return true;
    } catch (err) {
      // o conflito aparece nos avisos do salvamento automático
      if (!(err instanceof ApiError && err.reason === "version_mismatch"))
        setProblem(problemOf("O menu não foi salvo", err));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function preview() {
    // substituir o que outra pessoa salvou só com o clique em Salvar, como diz o aviso
    if (dirty && autosave.problem?.kind === "confirm") {
      say("Clique em Salvar para confirmar as alterações recuperadas antes de pré-visualizar.");
      return;
    }
    if (canEdit && dirty && !(await save())) return;
    navigate("/admin/site/menu/previa");
  }

  async function publish() {
    setProblem(null);
    setBusy("publish");
    try {
      const r = await site.globals.publish("nav", autosave.version, rev);
      forgetPreviewedRev("nav");
      toast({ title: `Menu publicado (versão ${r.liveVersion})`, variant: "success" });
      onReload();
    } catch (err) {
      const stale =
        err instanceof ApiError && (err.reason === "rev_mismatch" || err.reason === "version_mismatch");
      setProblem(
        stale
          ? {
              variant: "warning",
              title: "O rascunho mudou desde que você o abriu",
              message:
                "O menu foi salvo ou publicado em outra aba ou por outra pessoa. Recarregue, confira e publique de novo.",
              lines: [],
              reload: true,
            }
          : problemOf("O menu não foi publicado", err),
      );
      setBusy(null);
    }
  }

  const previewRev = usePreviewedRev("nav");
  const live = detail.live;
  const upToDate = live?.rev === rev && !dirty;
  let publishHint: string | null = null;
  if (upToDate) publishHint = "O menu publicado já é igual a este rascunho.";
  else if (dirty)
    publishHint = canPreview
      ? "Salve e pré-visualize o rascunho antes de publicar."
      : "Salve o rascunho antes de publicar.";
  else if (canPreview && previewRev !== rev)
    publishHint = "Pré-visualize o rascunho antes de publicar: é publicado exatamente o que você conferiu.";

  // ---------------------------------------------------------------- tela

  const defaultGroup = selected && (isNavGroup(selected.item) ? selected.item : selected.group);
  const removingCount = removing && isNavGroup(removing) ? removing.children.length : 0;
  const selectedBroken =
    selected &&
    !isNavGroup(selected.item) &&
    selected.item.link.kind === "page" &&
    unavailable.has(selected.item.link.pageId);

  return (
    <FieldServicesProvider services={services}>
      <div role="toolbar" aria-label="Ações do menu" className="flex flex-wrap items-center gap-2">
        {canEdit ? <AutosaveIndicator autosave={autosave} /> : null}
        {canEdit ? (
          <Button
            variant="secondary"
            loading={busy === "save"}
            disabled={busy !== null}
            onClick={() => void save()}
          >
            <Save aria-hidden="true" className="size-4" />
            Salvar
          </Button>
        ) : null}
        {canPreview ? (
          <Button variant="secondary" disabled={busy !== null} onClick={() => void preview()}>
            <Eye aria-hidden="true" className="size-4" />
            Pré-visualizar
          </Button>
        ) : null}
        {canPublish ? (
          <Button
            loading={busy === "publish"}
            disabled={publishHint !== null || busy !== null}
            aria-describedby={publishHint ? hintId : undefined}
            onClick={() => void publish()}
          >
            Publicar
          </Button>
        ) : null}
      </div>
      {canPublish && publishHint ? (
        <p id={hintId} className="text-sm text-ink-700">
          {publishHint}
        </p>
      ) : null}
      <p className="text-sm text-ink-700">
        {live
          ? `Versão publicada: ${live.number}, em ${formatDateTime(live.publishedAt)}${
              live.publishedBy ? ` por ${live.publishedBy.displayName}` : ""
            }.`
          : "O menu ainda não foi publicado."}
        {live && !upToDate ? " Há alterações não publicadas." : ""}
      </p>

      {!canEdit ? <Alert variant="info">Você pode ver o menu, mas não editá-lo.</Alert> : null}
      <RecoveryPrompt
        autosave={autosave}
        onRecover={(copy) => {
          const opened = openNav(copy);
          if (opened) setDoc(opened);
        }}
      />
      {deciding ? (
        <p className="text-sm text-ink-900">
          Recupere ou descarte essas alterações para continuar editando o menu.
        </p>
      ) : null}
      <AutosaveNotices autosave={autosave} onReload={onReload} conflictText={CONFLICT} />
      {problem ? (
        <Alert variant={problem.variant} reference={problem.reference} title={problem.title}>
          <p>{problem.message}</p>
          {problem.lines.length > 0 ? (
            <ul className="mt-1 list-disc pl-5">
              {problem.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : null}
          {problem.reload ? (
            <Button variant="secondary" className="mt-2" onClick={onReload}>
              Recarregar
            </Button>
          ) : null}
        </Alert>
      ) : null}
      {canEdit && incomplete.length > 0 ? (
        <Alert variant="warning" title="O menu não é salvo enquanto houver itens incompletos">
          <ul className="list-disc pl-5">
            {incomplete.map(({ item, message: why }) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="min-h-6 min-w-6 font-medium underline underline-offset-2"
                  onClick={() => goTo(item.id)}
                >
                  {itemName(item)}
                </button>
                : {why}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}

      {canEdit ? (
        <fieldset className="m-0 flex flex-wrap items-center gap-2 border-0 p-0">
          <legend className="sr-only">Adicionar ao menu</legend>
          {canPreview ? (
            <Button ref={addButton} variant="secondary" disabled={!editable} onClick={() => openAdd("page")}>
              <Plus aria-hidden="true" className="size-4" />
              Adicionar página
            </Button>
          ) : null}
          <Button
            ref={canPreview ? undefined : addButton}
            variant="secondary"
            disabled={!editable}
            onClick={() => openAdd("url")}
          >
            <Plus aria-hidden="true" className="size-4" />
            Adicionar link externo
          </Button>
          <Button variant="secondary" disabled={!editable} onClick={() => openAdd("group")}>
            <Plus aria-hidden="true" className="size-4" />
            Adicionar grupo
          </Button>
        </fieldset>
      ) : null}
      {canEdit && !canPreview ? (
        <p className="text-sm text-ink-700">
          Seu perfil não pode ver as páginas do site, por isso não dá para escolher páginas aqui.
        </p>
      ) : null}
      <p role="status" aria-live="polite" data-nav-message="" className="min-h-6 text-sm text-ink-900">
        {message}
      </p>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-label="Itens do menu" className="rounded-md border border-ink-300 bg-white p-3">
          <p className="mb-2 text-sm text-ink-700">{`${total} de ${NAV_LIMITS.items} itens`}</p>
          {total === 0 ? (
            <div className="py-4 text-ink-800">
              <p className="font-semibold">O menu está vazio</p>
              <p>
                {!canEdit
                  ? "Quem pode editar o menu ainda não adicionou itens."
                  : canPreview
                    ? "Comece por “Adicionar página” para levar os visitantes a uma página do site. Para juntar vários itens, use “Adicionar grupo”."
                    : "Comece por “Adicionar link externo”. Para juntar vários itens, use “Adicionar grupo”."}
              </p>
            </div>
          ) : (
            <TreeView
              ref={tree}
              items={treeItems}
              label="Menu do site"
              selectedId={selectedId}
              onSelect={setSelectedId}
              onItemKeyDown={onItemKeyDown}
              renderLabel={(i) => (
                <>
                  {i.label}
                  {i.note ? <span className="text-ink-700"> {i.note}</span> : null}
                  {i.broken ? (
                    <span className="block whitespace-normal font-medium text-amber-900"> {UNAVAILABLE}</span>
                  ) : null}
                </>
              )}
            />
          )}
          {canEdit && total > 0 ? (
            <p className="mt-3 text-sm text-ink-700">
              No teclado: Alt+↑ e Alt+↓ mudam a ordem; Alt+→ põe o item no grupo logo acima e Alt+← o tira do
              grupo.
            </p>
          ) : null}
        </section>

        {total > 0 ? (
          <section aria-label="Item selecionado" className="rounded-md border border-ink-300 bg-white p-3">
            {selected ? (
              <div key={selected.item.id} className="flex flex-col gap-4">
                <h2 className="font-semibold break-words text-ink-900">{itemName(selected.item)}</h2>
                {selectedBroken ? (
                  <p className="text-sm text-amber-900">
                    Este item {UNAVAILABLE} e não aparece no site. Publique a página, escolha outra ou remova
                    o item.
                  </p>
                ) : null}
                <ItemFields
                  item={selected.item}
                  disabled={!editable}
                  canPickPage={canPreview}
                  onChange={change}
                />
                {canEdit ? (
                  <div className="grid grid-cols-2 gap-2">
                    {STRUCTURE_KEYMAP.map((b) => {
                      const Icon = MOVE_ICONS[b.command];
                      return (
                        <Button
                          key={b.command}
                          variant="secondary"
                          className="px-2"
                          title={b.shortcut}
                          disabled={!editable}
                          onClick={() => move(selected.item.id, b.command)}
                        >
                          <Icon aria-hidden="true" className="size-4" />
                          {b.label}
                        </Button>
                      );
                    })}
                    <Button
                      variant="ghost"
                      className="col-span-2"
                      disabled={!editable}
                      onClick={() => setRemoving(selected.item)}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                      Remover do menu
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="text-ink-700">
                {canEdit
                  ? "Selecione um item para editar, mover ou remover."
                  : "Selecione um item para ver o destino."}
              </p>
            )}
          </section>
        ) : null}
      </div>

      {adding ? (
        <AddItemDialog
          kind={adding}
          doc={doc}
          defaultGroupId={defaultGroup?.id ?? null}
          pageOf={(id) => pages.current.get(id)}
          onAdd={add}
          onClose={() => setAdding(null)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          title={`Remover “${itemName(removing)}” do menu?`}
          description={
            removingCount > 0
              ? `Os itens dentro do grupo também saem do menu (${removingCount}). As páginas continuam no site.`
              : "O item sai do rascunho. O site só muda quando o menu for publicado."
          }
          confirmLabel="Remover"
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </FieldServicesProvider>
  );
}
