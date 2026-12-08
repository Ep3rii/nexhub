import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { buildDoc, imageNode, nodeId, sectionNode, textNode } from "../helpers/site-docs.ts";
import { E2E_ADMIN } from "./env.ts";
import {
  type ApiSession,
  api,
  apiLogin,
  login,
  publishPage,
  runSetup,
  uploadImage,
  withAdminApi,
} from "./helpers.ts";

// T069 (etapa 1): liberdade com segurança no construtor (US7-2 e US7-4).
// - Cenário 36 (D2, FR-010, research R24): a cor que deixaria um texto ilegível não é aplicada no
//   editor (texto livre, imagem de fundo sem véu, véu do tema e véu livre, legenda de Imagem) e a
//   API recusa o mesmo documento com `400 contrast_insufficient` e a medição; o véu do tema chega
//   à folha publicada como `var(--nx-veil-secondary-75)`.
// - Cenário 37 (FR-010b): ocultar no celular e no tablet, recusa de ocultar nos três tamanhos,
//   empilhar as colunas de uma seção 1-2 no celular com a ordem invertida; o mesmo resultado no
//   canvas (Celular, Tablet e Computador), na pré-visualização e no site em 360, 800 e 1280 px.
//
// Os documentos de partida entram pela API (o arrasto tem specs próprios); as escolhas do
// cenário são feitas pela interface do editor, como uma pessoa faria.

test.describe.configure({ mode: "serial" });

const ADMIN_PASSWORD = "carambola-no-telhado-58";

test.beforeAll(async () => {
  // a senha do admin muda em outros specs: estado conhecido pela redefinição e pela troca
  // obrigatória feita pela API
  const reset = runSetup("e2e", ["reset-admin-password", `--user=${E2E_ADMIN.username}`, "--skip-service"]);
  expect(reset.status, reset.output).toBe(0);
  const temporary = /Senha temporária de "admin": (\S+)/.exec(reset.output)?.[1] ?? "";
  expect(temporary, reset.output).not.toBe("");
  const s = await apiLogin("e2e", E2E_ADMIN.username, temporary);
  try {
    await api(s, "POST", "/auth/password", { currentPassword: temporary, newPassword: ADMIN_PASSWORD });
  } finally {
    await s.request.dispose();
  }
});

const withAdmin = <T>(fn: (s: ApiSession) => Promise<T>) => withAdminApi("e2e", fn, ADMIN_PASSWORD);

// ------------------------------------------------------------------ ajudantes do editor

/** Abre o construtor da página e espera o canvas. */
async function openEditor(page: Page, pageId: number, title: string) {
  await page.goto(`/#/admin/site/paginas/${pageId}/editar`);
  await expect(page.getByRole("heading", { level: 1, name: `Editar: ${title}` })).toBeVisible();
  await expect(page.locator("[data-canvas]")).toBeVisible();
}

/** Seleciona o nó pelo botão do rótulo da moldura (caminho do teclado) e abre a aba dada. */
async function selectNode(page: Page, id: string, tab?: "Aparência" | "Tamanho de tela") {
  const button = page.locator(`[data-frame-select="${id}"]`);
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  if (tab) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
  }
}

/** Campo de cor do painel de propriedades (o `fieldset` com a legenda dada). */
const colorField = (page: Page, legend: string) => page.getByRole("group", { name: legend, exact: true });

/** Escolhe "Cor personalizada" e digita o código; devolve o campo. */
async function customColor(page: Page, legend: string, hex: string) {
  const field = colorField(page, legend);
  const custom = field.getByRole("radio", { name: "Cor personalizada" });
  if (!(await custom.isChecked())) await custom.check();
  await field.getByRole("textbox", { name: "Código da cor (#RRGGBB)" }).fill(hex);
  return field;
}

/** "Salvar" do editor: espera o `PUT …/draft` aceito. */
async function saveDraft(page: Page) {
  const saved = page.waitForResponse(
    (r) =>
      /\/api\/v1\/site\/pages\/\d+\/draft$/.test(new URL(r.url()).pathname) && r.request().method() === "PUT",
  );
  await page
    .getByRole("toolbar", { name: "Ações do editor" })
    .getByRole("button", { name: "Salvar" })
    .click();
  expect((await saved).status()).toBe(200);
}

/** Publica pela API o rascunho atual da página. */
async function publishDraft(s: ApiSession, pageId: number) {
  const current = await api<{ version: number; draft: { rev: number; doc: Doc } }>(
    s,
    "GET",
    `/site/pages/${pageId}`,
  );
  await api(s, "POST", `/site/pages/${pageId}/publish`, {
    version: current.version,
    draftRev: current.draft.rev,
  });
  return current.draft.doc;
}

/** Nó do documento pelo id (ou erro). */
function nodeById(doc: Doc, id: string): DocNode {
  const visit = (list: readonly DocNode[]): DocNode | undefined => {
    for (const n of list) {
      if (n.id === id) return n;
      const inner = n.children ? visit(n.children) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  const found = visit(doc.nodes);
  if (!found) throw new Error(`nó ${id} ausente do documento`);
  return found;
}

// ------------------------------------------------------------------ cenário 36: contraste

test("cenário 36: cor ilegível bloqueada no editor e na API; véu do tema na folha publicada", async ({
  page,
}) => {
  const ids = {
    plain: nodeId("txt"),
    photo: nodeId("sec"),
    overPhoto: nodeId("txt"),
    image: nodeId("img"),
  };
  const title = "Liberdade e contraste";
  const slug = "liberdade-contraste";

  const created = await withAdmin(async (s) => {
    const image = await uploadImage(s);
    const captioned = imageNode(image.id, "Fachada da sede", { id: ids.image });
    captioned.props.caption = "Sede, vista da rua";
    const doc = buildDoc("page", [
      // texto sobre o fundo branco do tema (`surface`)
      sectionNode([[textNode("Texto sobre fundo branco", { id: ids.plain })]], { label: "Fundo branco" }),
      // seção com imagem de fundo e véu preto de 75 %; texto branco por cima
      sectionNode(
        [
          [
            textNode("Texto sobre a foto", {
              id: ids.overPhoto,
              style: { text: { color: { token: "white" } } },
            }),
          ],
        ],
        {
          id: ids.photo,
          label: "Foto de fundo",
          style: {
            bg: {
              image: {
                imageId: image.id,
                fit: "cover",
                position: "center",
                overlay: { color: { token: "black" }, opacity: 75 },
              },
            },
            padding: { y: "8" },
          },
        },
      ),
      sectionNode([[captioned]], { label: "Imagem com legenda" }),
    ]);
    return publishPage(s, { title, slug, doc });
  });

  await login(page, E2E_ADMIN.username, ADMIN_PASSWORD);
  await openEditor(page, created.id, title);
  const canvas = page.locator("[data-canvas]");

  // --- texto com cor livre: #999999 recusada (2,84:1), #595959 aplicada (7:1)
  await selectNode(page, ids.plain, "Aparência");
  const textColor = await customColor(page, "Cor do texto", "#999999");
  await expect(textColor.getByRole("alert")).toContainText("Contraste 2,84:1; o mínimo é 4,5:1");
  await expect(textColor.getByRole("alert")).toContainText("Cor não aplicada");
  await expect(canvas.locator(`.nx-n-${ids.plain}`)).not.toHaveCSS("color", "rgb(153, 153, 153)");

  await textColor.getByRole("textbox", { name: "Código da cor (#RRGGBB)" }).fill("#595959");
  await expect(textColor.getByRole("alert")).toHaveCount(0);
  await expect(textColor).toContainText("Contraste 7:1; o mínimo é 4,5:1");
  await expect(canvas.locator(`.nx-n-${ids.plain}`)).toHaveCSS("color", "rgb(89, 89, 89)");

  // --- imagem de fundo: sem véu recusado; véu do tema e véu livre aceitos se o pior caso passa
  await selectNode(page, ids.photo, "Aparência");
  const veil = page.getByRole("combobox", { name: "Véu sobre a imagem" });
  await expect(veil).toHaveValue("75");
  await veil.selectOption("");
  await expect(page.getByText("Texto sobre imagem de fundo precisa de um véu")).toBeVisible();
  await expect(veil).toHaveValue("75");

  const veilColor = colorField(page, "Cor do véu");
  await veilColor.getByRole("radio", { name: "Secundária" }).check();
  await expect(veilColor.getByRole("alert")).toHaveCount(0);
  await expect(veilColor.getByRole("radio", { name: "Secundária" })).toBeChecked();

  // véu livre preto: o texto branco passa sobre imagem clara ou escura (pior caso)
  await customColor(page, "Cor do véu", "#000000");
  await expect(veilColor.getByRole("alert")).toHaveCount(0);
  // véu livre branco: o texto branco some sobre imagem clara
  await veilColor.getByRole("textbox", { name: "Código da cor (#RRGGBB)" }).fill("#ffffff");
  await expect(veilColor.getByRole("alert")).toContainText(
    /Cor não aplicada: Contraste 1:1; o mínimo é 4,5:1/,
  );
  // de volta ao véu do tema
  await veilColor.getByRole("radio", { name: "Secundária" }).check();
  await expect(veilColor.getByRole("radio", { name: "Secundária" })).toBeChecked();
  await expect(veilColor.getByRole("alert")).toHaveCount(0);

  // --- legenda da Imagem com cor livre ilegível: recusada como qualquer texto
  await selectNode(page, ids.image, "Aparência");
  const captionColor = await customColor(page, "Cor do texto", "#fefefe");
  await expect(captionColor.getByRole("alert")).toContainText(
    /Cor não aplicada: Contraste 1(,\d+)?:1; o mínimo é 4,5:1/,
  );

  await saveDraft(page);

  // o rascunho gravado tem só as cores aceitas; publicado, a folha usa o véu do tema
  const anonymous = page.context().request;
  await withAdmin(async (s) => {
    const doc = await publishDraft(s, created.id);
    expect(nodeById(doc, ids.plain).style?.text?.color).toEqual({ hex: "#595959" });
    expect(nodeById(doc, ids.photo).style?.bg?.image?.overlay).toEqual({
      color: { token: "secondary" },
      opacity: 75,
    });
    // "Cor personalizada" parte do preto (aceito); o #fefefe recusado não chegou ao rascunho
    expect(nodeById(doc, ids.image).style?.text?.color).not.toEqual({ hex: "#fefefe" });
  });
  const live = await anonymous.get(`/api/v1/public/pages/${slug}`);
  expect(live.status()).toBe(200);
  const { page: published } = (await live.json()) as { page: { styles: { page: string } } };
  const sheet = await anonymous.get(published.styles.page);
  expect(sheet.status()).toBe(200);
  const css = await sheet.text();
  expect(css).toContain(`.nx-n-${ids.photo}`);
  expect(css).toContain("var(--nx-veil-secondary-75)");
  expect(css).toContain("#595959");

  // --- API: a mesma cor ilegível gravada direto no `PUT …/draft`
  await withAdmin(async (s) => {
    const current = await api<{ version: number }>(s, "GET", `/site/pages/${created.id}`);
    const res = await s.request.fetch(`/api/v1/site/pages/${created.id}/draft`, {
      method: "PUT",
      headers: { "X-CSRF-Token": s.csrfToken },
      data: {
        title,
        loginOnly: false,
        doc: buildDoc("page", [
          sectionNode([[textNode("Cinza demais", { style: { text: { color: { hex: "#999999" } } } })]]),
        ]),
        version: current.version,
      },
    });
    expect(res.status()).toBe(400);
    const body = (await res.json()) as {
      error: { code: string; reason: string; fields: Array<Record<string, unknown>> };
    };
    expect(body.error).toMatchObject({ code: "validation", reason: "contrast_insufficient" });
    const field = body.error.fields.find((f) => f.path === "nodes[0].children[0].children[0]");
    expect(field).toMatchObject({ minimum: 4.5, foreground: "#999999", background: "#ffffff" });
    expect(field?.ratio).toBeGreaterThan(2.8);
    expect(field?.ratio).toBeLessThan(2.9);
    // nada foi gravado
    expect((await api<{ version: number }>(s, "GET", `/site/pages/${created.id}`)).version).toBe(
      current.version,
    );
  });
});

// ------------------------------------------------------------------ cenário 37: tamanhos de tela

type Layout = "lado a lado" | "empilhadas, 2 antes da 1" | "empilhadas, 1 antes da 2" | "indefinido";

/** Disposição das duas colunas pelas caixas na tela. */
async function columnsLayout(first: Locator, second: Locator): Promise<Layout> {
  const a = await first.boundingBox();
  const b = await second.boundingBox();
  if (!a || !b) return "indefinido";
  if (Math.abs(a.y - b.y) < 2 && a.x + a.width <= b.x + 1) return "lado a lado";
  if (b.y + b.height <= a.y + 1) return "empilhadas, 2 antes da 1";
  if (a.y + a.height <= b.y + 1) return "empilhadas, 1 antes da 2";
  return "indefinido";
}

interface ScreenIds {
  section: string;
  col1: string;
  col2: string;
  hideMobile: string;
  hideTablet: string;
  tryAll: string;
}

/** O que cada largura deve mostrar (cenário 37). */
const EXPECTED = {
  mobile: { hidden: "hideMobile", shown: "hideTablet", layout: "empilhadas, 2 antes da 1" },
  tablet: { hidden: "hideTablet", shown: "hideMobile", layout: "lado a lado" },
  desktop: { hidden: null, shown: null, layout: "lado a lado" },
} as const satisfies Record<
  string,
  { hidden: keyof ScreenIds | null; shown: keyof ScreenIds | null; layout: Layout }
>;

/** Confere a visibilidade e a disposição na pré-visualização ou no site (`scope` = `.nx-site`). */
async function expectRendered(scope: Locator, ids: ScreenIds, width: keyof typeof EXPECTED) {
  const want = EXPECTED[width];
  const node = (id: string) => scope.locator(`.nx-n-${id}`);
  for (const key of ["hideMobile", "hideTablet", "tryAll"] as const) {
    if (want.hidden === key) await expect(node(ids[key]), `${key} oculto (${width})`).toBeHidden();
    else await expect(node(ids[key]), `${key} visível (${width})`).toBeVisible();
  }
  await expect
    .poll(() => columnsLayout(node(ids.col1), node(ids.col2)), { message: `colunas (${width})` })
    .toBe(want.layout);
}

test("cenário 37: ocultar e empilhar por tamanho de tela no canvas, na pré-visualização e no site", async ({
  page,
}) => {
  const title = "Liberdade e telas";
  const slug = "liberdade-telas";
  const columns = sectionNode([[textNode("Primeira coluna")], [textNode("Segunda coluna")]], {
    layout: "1-2",
    label: "Duas colunas",
  });
  // começa lado a lado em todas as telas; o empilhamento é escolhido no editor
  columns.props.stackOn = "never";
  const [col1, col2] = columns.children ?? [];
  if (!col1 || !col2) throw new Error("seção sem as duas colunas");
  const ids: ScreenIds = {
    section: columns.id,
    col1: col1.id,
    col2: col2.id,
    hideMobile: nodeId("txt"),
    hideTablet: nodeId("txt"),
    tryAll: nodeId("txt"),
  };
  const doc = buildDoc("page", [
    columns,
    sectionNode(
      [
        [
          textNode("Some no celular", { id: ids.hideMobile }),
          textNode("Some no tablet", { id: ids.hideTablet }),
          textNode("Aparece em todas as telas", { id: ids.tryAll }),
        ],
      ],
      { label: "Blocos por tamanho" },
    ),
  ]);
  const created = await withAdmin((s) => publishPage(s, { title, slug, doc }));

  await login(page, E2E_ADMIN.username, ADMIN_PASSWORD);
  await openEditor(page, created.id, title);
  const checkbox = (name: string) => page.getByRole("checkbox", { name });

  // --- ocultar no celular e no tablet
  await selectNode(page, ids.hideMobile, "Tamanho de tela");
  await checkbox("Ocultar no celular").click();
  await expect(checkbox("Ocultar no celular")).toBeChecked();

  await selectNode(page, ids.hideTablet, "Tamanho de tela");
  await checkbox("Ocultar no tablet").click();
  await expect(checkbox("Ocultar no tablet")).toBeChecked();

  // --- ocultar nos três tamanhos é recusado; depois o bloco volta a aparecer em todos
  await selectNode(page, ids.tryAll, "Tamanho de tela");
  await checkbox("Ocultar no celular").click();
  await checkbox("Ocultar no tablet").click();
  await checkbox("Ocultar no computador").click();
  await expect(page.getByText("O bloco ficaria oculto em todas as telas.")).toBeVisible();
  await expect(checkbox("Ocultar no computador")).not.toBeChecked();
  await expect(checkbox("Ocultar no computador")).toHaveAttribute("aria-invalid", "true");
  await checkbox("Ocultar no celular").click();
  await checkbox("Ocultar no tablet").click();
  await expect(checkbox("Ocultar no celular")).not.toBeChecked();
  await expect(checkbox("Ocultar no tablet")).not.toBeChecked();

  // --- seção 1-2: empilhar no celular, com a segunda coluna primeiro
  await selectNode(page, ids.section, "Tamanho de tela");
  await page.getByRole("combobox", { name: "Empilhar as colunas" }).selectOption("mobile");
  await page.getByRole("button", { name: "Descer a coluna 1 na ordem empilhada" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "1º: coluna 2" })).toBeVisible();

  // --- canvas nas três larguras: o oculto fica esmaecido, com o selo; as colunas seguem o site
  const canvas = page.locator("[data-canvas]");
  const frame = (id: string) => canvas.locator(`[data-node-frame="${id}"]`);
  const widths = page.getByRole("group", { name: "Largura da prévia" });
  const canvasWidths = [
    ["mobile", "Celular (390 px)"],
    ["tablet", "Tablet (768 px)"],
    ["desktop", "Computador (1280 px)"],
  ] as const;
  for (const [width, label] of canvasWidths) {
    await widths.getByText(label).click();
    await expect(canvas).toHaveAttribute("data-canvas-width", width);
    const want = EXPECTED[width];
    for (const key of ["hideMobile", "hideTablet", "tryAll"] as const) {
      const f = frame(ids[key]);
      await expect(f, `${key} no canvas (${width})`).toBeVisible();
      if (want.hidden === key) {
        await expect(f).toHaveAttribute("data-hidden", "");
        await expect(f).toContainText(width === "mobile" ? "Oculto no celular" : "Oculto no tablet");
      } else {
        await expect(f).not.toHaveAttribute("data-hidden", "");
      }
    }
    await expect
      .poll(() => columnsLayout(frame(ids.col1), frame(ids.col2)), {
        message: `colunas no canvas (${width})`,
      })
      .toBe(want.layout);
  }

  // --- pré-visualização nas três larguras
  await saveDraft(page);
  await page
    .getByRole("toolbar", { name: "Ações do editor" })
    .getByRole("button", { name: "Pré-visualizar" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: `Pré-visualizar: ${title}` })).toBeVisible();
  const preview = page.getByTestId("preview-site");
  const previewWidths = [
    ["mobile", "Celular (390 px)"],
    ["tablet", "Tablet (768 px)"],
    ["desktop", "Computador (1280 px)"],
  ] as const;
  for (const [width, label] of previewWidths) {
    await page.getByRole("radio", { name: label }).check();
    await expect(preview).toHaveAttribute("data-width", width);
    await expectRendered(preview, ids, width);
  }

  // --- publicado: o site em 360, 800 e 1280 px mostra o mesmo que a prévia
  await withAdmin(async (s) => {
    const published = await publishDraft(s, created.id);
    expect(nodeById(published, ids.hideMobile).responsive).toEqual({ hide: { mobile: true } });
    expect(nodeById(published, ids.hideTablet).responsive).toEqual({ hide: { tablet: true } });
    expect(nodeById(published, ids.tryAll).responsive).toBeUndefined();
    expect(nodeById(published, ids.section).props).toMatchObject({ stackOn: "mobile", mobileOrder: [1, 0] });
  });
  const siteWidths = [
    ["mobile", 360],
    ["tablet", 800],
    ["desktop", 1280],
  ] as const;
  for (const [width, px] of siteWidths) {
    await page.setViewportSize({ width: px, height: 900 });
    await page.goto(`/#/p/${slug}`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    const site = page.locator(".nx-site").first();
    await expectRendered(site, ids, width);
    // sem rolagem horizontal em nenhuma largura
    expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
  }
});
