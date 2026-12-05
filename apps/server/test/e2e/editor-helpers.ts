import type { Doc } from "@nexhub/shared/site/doc";
import { expect, type Locator, type Page } from "@playwright/test";
import { buildDoc } from "../helpers/site-docs.ts";
import { E2E_ADMIN, type SUITES } from "./env.ts";
import { type ApiSession, api, runSetup, withAdminApi, withApi } from "./helpers.ts";

/**
 * Ajudantes dos e2e do construtor (editor-keyboard, editor-dnd, editor-csp e o axe do construtor):
 * senha do administrador, rascunho de página pela API, abertura do editor e as conferências de
 * acessibilidade que se repetem (foco não encoberto, alvo mínimo, anúncio da região `aria-live`).
 */

type Suite = keyof typeof SUITES;

/**
 * Volta a senha do administrador para {@link E2E_ADMIN}`.password`: outros specs trocam a senha
 * (auth, users, backup, editor-csp; no axe, admin.spec deixa uma temporária). Gera uma temporária
 * pelo `setup.mjs` e faz a troca obrigatória pela API, então o login pela tela entra direto.
 */
export async function restoreAdminPassword(suite: Suite): Promise<void> {
  const reset = runSetup(suite, ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
  expect(temporary, reset.output).not.toBe("");
  await withApi(suite, E2E_ADMIN.username, temporary, (s) =>
    api(s, "POST", "/auth/password", { currentPassword: temporary, newPassword: E2E_ADMIN.password }),
  );
}

export interface DraftPage {
  id: number;
  slug: string;
}

/**
 * Cria (ou reaproveita, pelo endereço) uma página e grava o rascunho com o documento dado, sem
 * publicar. Cada teste usa um endereço próprio (com o navegador ou a largura no nome), então os
 * projetos que rodam o mesmo spec na mesma instalação não se atrapalham.
 */
export async function saveDraftPage(
  s: ApiSession,
  input: { title: string; slug: string; doc: Doc },
): Promise<DraftPage> {
  const { items } = await api<{ items: Array<{ id: number; slug: string }> }>(
    s,
    "GET",
    `/site/pages?q=${encodeURIComponent(input.slug)}&pageSize=100`,
  );
  let id = items.find((p) => p.slug === input.slug)?.id;
  if (id === undefined)
    id = (await api<{ id: number }>(s, "POST", "/site/pages", { title: input.title, slug: input.slug })).id;
  const current = await api<{ version: number }>(s, "GET", `/site/pages/${id}`);
  await api(s, "PUT", `/site/pages/${id}/draft`, {
    title: input.title,
    loginOnly: false,
    doc: input.doc,
    version: current.version,
  });
  return { id, slug: input.slug };
}

/** Rascunho de página como administrador (a senha precisa ser a de {@link E2E_ADMIN}). */
export function adminDraftPage(suite: Suite, input: { title: string; slug: string; doc: Doc }) {
  return withAdminApi(suite, (s) => saveDraftPage(s, input));
}

/** Documento de página validado (falha cedo se o roteiro montar algo que o servidor recusaria). */
export const draftDoc = (nodes: Doc["nodes"]): Doc => buildDoc("page", nodes);

/** Endereço válido a partir de um nome de projeto do Playwright ("chromium-390" → "chromium-390"). */
export const slugPart = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Abre o construtor da página e espera o canvas e a Estrutura. */
export async function openEditor(page: Page, pageId: number, title: string): Promise<void> {
  await page.goto(`/#/admin/site/paginas/${pageId}/editar`);
  await expect(page.getByRole("heading", { level: 1, name: `Editar: ${title}` })).toBeVisible();
  await expect(page.locator("[data-canvas]")).toBeVisible();
  await expect(page.getByRole("tree", { name: "Estrutura da página" })).toBeVisible();
}

/** Região `aria-live` única do editor (o texto pode ter um espaço no fim, para repetir a leitura). */
export const announcer = (page: Page) => page.locator("[data-editor-announcer]");

/** Espera o anúncio exato (sem o espaço de repetição). */
export async function expectAnnounced(page: Page, text: string): Promise<void> {
  await expect(announcer(page)).toHaveText(text, { useInnerText: false });
}

/** Item da Estrutura pelo rótulo exato ("Texto “Bem-vindo”", "Coluna 2"). */
export const treeItem = (scope: Page | Locator, name: string) =>
  scope.getByRole("treeitem", { name, exact: true });

// Os trechos abaixo rodam no navegador. O tsconfig do servidor não traz os tipos de DOM (e
// incluí-los valeria para todo o código do servidor): estas declarações valem só neste módulo.
interface DomRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
  width: number;
  height: number;
}
interface DomEl {
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): ArrayLike<DomEl>;
  getBoundingClientRect(): DomRect;
  contains(other: DomEl | null): boolean;
  textContent: string | null;
  tagName: string;
  className: unknown;
}
declare const document: {
  getElementById(id: string): DomEl | null;
  elementFromPoint(x: number, y: number): DomEl | null;
};
declare const innerHeight: number;
declare const innerWidth: number;

// As funções vão serializadas para o navegador: cada uma traz o próprio `label`.

/**
 * Filhos diretos de um item da Estrutura, na ordem (rótulos). O grupo de filhos fica ao lado do
 * item no DOM e é dele por `aria-owns` (TreeView).
 */
export async function childLabels(item: Locator): Promise<string[]> {
  return item.evaluate((el: DomEl) => {
    const label = (c: DomEl) => {
      const id = c.getAttribute("aria-labelledby");
      return ((id ? document.getElementById(id)?.textContent : c.textContent) ?? "").trim();
    };
    const groupId = el.getAttribute("aria-owns");
    const group = groupId ? document.getElementById(groupId) : null;
    return group ? Array.from(group.querySelectorAll(':scope > [role="treeitem"]')).map(label) : [];
  });
}

/** Filho direto de um item da Estrutura pelo rótulo exato (há várias "Coluna 2" na página). */
export async function childItem(item: Locator, name: string): Promise<Locator> {
  const id = await item.evaluate((el: DomEl, wanted: string) => {
    const label = (c: DomEl) => {
      const lid = c.getAttribute("aria-labelledby");
      return ((lid ? document.getElementById(lid)?.textContent : c.textContent) ?? "").trim();
    };
    const groupId = el.getAttribute("aria-owns");
    const group = groupId ? document.getElementById(groupId) : null;
    const found = group
      ? Array.from(group.querySelectorAll(':scope > [role="treeitem"]')).find((c) => label(c) === wanted)
      : undefined;
    return found?.getAttribute("data-tree-id") ?? null;
  }, name);
  if (!id) throw new Error(`Estrutura: "${name}" não é filho direto do item`);
  return item.page().locator(`[role="treeitem"][data-tree-id="${id}"]`);
}

/** Itens do primeiro nível da Estrutura, na ordem. */
export async function rootLabels(page: Page): Promise<string[]> {
  return page.getByRole("tree", { name: "Estrutura da página" }).evaluate((tree: DomEl) =>
    Array.from(tree.querySelectorAll(':scope > [role="treeitem"]')).map((c) => {
      const id = c.getAttribute("aria-labelledby");
      return ((id ? document.getElementById(id)?.textContent : c.textContent) ?? "").trim();
    }),
  );
}

/**
 * O elemento está na área visível e o ponto central dele não fica sob nenhuma outra camada (as
 * barras fixas do editor, por exemplo): WCAG 2.4.11, "Foco não encoberto (mínimo)".
 */
export async function expectNotObscured(locator: Locator, label: string): Promise<void> {
  const result = await locator.evaluate((el: DomEl) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 12), r.top + r.height / 2);
    return {
      inView: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
      onTop: hit !== null && (hit === el || el.contains(hit)),
      hit: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 80)}` : "nada",
    };
  });
  expect(result.inView, `${label}: fora da área visível`).toBe(true);
  expect(result.onTop, `${label}: encoberto por ${result.hit}`).toBe(true);
}

/** O alvo tem pelo menos 24 × 24 px (WCAG 2.5.8, "Tamanho do alvo (mínimo)"). */
export async function expectMinTarget(locator: Locator, label: string, min = 24): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, `${label}: sem caixa`).not.toBeNull();
  expect(box?.width ?? 0, `${label}: largura`).toBeGreaterThanOrEqual(min);
  expect(box?.height ?? 0, `${label}: altura`).toBeGreaterThanOrEqual(min);
}

/**
 * Arrasta com o mouse do centro de `from` até o ponto `to` (centro do elemento, ou um ponto),
 * em passos, como uma pessoa: o sensor de ponteiro do dnd-kit só ativa depois de um movimento.
 */
export async function mouseDrag(
  page: Page,
  from: Locator,
  to: Locator | { x: number; y: number },
  opts: { steps?: number; beforeDrop?: () => Promise<void> } = {},
): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const a = await from.boundingBox();
  if (!a) throw new Error("arrasto: origem sem caixa");
  const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // primeiro movimento curto: ativa o arrasto antes de seguir até o alvo
  await page.mouse.move(start.x + 6, start.y + 6, { steps: 3 });
  let end: { x: number; y: number };
  if ("x" in to) end = to;
  else {
    const b = await to.boundingBox();
    if (!b) throw new Error("arrasto: alvo sem caixa");
    end = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  const steps = opts.steps ?? 15;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(
      start.x + ((end.x - start.x) * i) / steps,
      start.y + ((end.y - start.y) * i) / steps,
    );
  }
  // um último movimento parado no alvo: a colisão é recalculada com o alvo sob o ponteiro
  await page.mouse.move(end.x + 1, end.y + 1);
  await page.mouse.move(end.x, end.y);
  await opts.beforeDrop?.();
  await page.mouse.up();
}

/**
 * Espera o fim da operação de arrasto (atributos do plugin `Feedback` do dnd-kit): até lá um
 * novo arrasto é ignorado.
 */
export const dndIdle = (page: Page) =>
  expect(page.locator("[data-dnd-dragging], [data-dnd-dropping], [data-dnd-placeholder]")).toHaveCount(0);
