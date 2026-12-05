import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { crc32, deflateSync } from "node:zlib";
import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import type { NavDoc } from "@nexhub/shared/site/nav";
import { NODE_TYPES, type NodeType } from "@nexhub/shared/site/nodes/index";
import { checkDocContrast } from "@nexhub/shared/site/style/contrast";
import { THEME_SEED, themePalette } from "@nexhub/shared/site/theme";
import { type APIRequestContext, expect, type Page, request } from "@playwright/test";
import {
  buildDoc,
  buttonNode,
  footerContactsNode,
  footerDoc,
  gridNode,
  headerDoc,
  imageNode,
  linkBarNode,
  navDoc,
  nodeId,
  pageDoc,
  sectionNode,
  siteLogoNode,
  tableNode,
  textNode,
  urlLink,
} from "../helpers/site-docs.ts";
import { E2E_ADMIN, SUITES } from "./env.ts";

/**
 * Ajudantes das suítes Playwright: banco da instalação de teste, `setup.mjs`, login pela tela e,
 * pela API com sessão `panel`, os dados das histórias da 002 (T045; quickstart, "Pré-requisitos"):
 * perfis, contas, páginas publicadas, globais, a página de referência "todos os blocos" e o
 * diretório preenchido.
 *
 * Os ajudantes de dados são **idempotentes**: procuram pelo nome (perfil, área, conta, categoria,
 * sigla, sistema) ou pelo endereço (página) e reaproveitam o que já existe. O axe roda o mesmo
 * spec nas três larguras sobre a mesma instalação (env.ts, `A11Y_PROJECTS`), e cada largura pode
 * chamar os mesmos ajudantes sem conflito.
 */

type Suite = keyof typeof SUITES;

/** Abre o banco da instalação (o servidor continua rodando; SQLite em WAL aceita isso). */
export function withDb<T>(suite: Suite, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(SUITES[suite].root, "data", "db", "app.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    return fn(db);
  } finally {
    db.close();
  }
}

/** Roda `node setup.mjs <args>` na instalação de teste, como um operador no servidor. */
export function runSetup(suite: Suite, args: string[]) {
  const { root } = SUITES[suite];
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined && !k.startsWith("NEXHUB_")) env[k] = v;
  const r = spawnSync(process.execPath, ["setup.mjs", ...args], {
    cwd: root,
    env: { ...env, NEXHUB_SETUP_ROOT: root },
    encoding: "utf8",
  });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

/**
 * Preenche e envia o formulário de login do painel. A tela busca o token CSRF pré-sessão
 * (`GET /api/v1/auth/csrf`, T051) logo antes de cada envio; o ajudante confere que a busca
 * aconteceu e deu certo.
 */
export async function submitLogin(page: Page, username: string, password: string) {
  await page.getByRole("textbox", { name: "Usuário" }).fill(username);
  await page.getByRole("textbox", { name: "Senha" }).fill(password);
  const pre = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/v1/auth/csrf" && r.request().method() === "GET",
  );
  await page.getByRole("button", { name: "Entrar" }).click();
  expect((await pre).status()).toBe(200);
}

/** Abre o painel e entra; termina com a tela inicial visível. */
export async function login(page: Page, username: string, password: string) {
  await page.goto("/#/admin");
  await submitLogin(page, username, password);
  await expect(page.getByRole("heading", { level: 1, name: /^Olá,/ })).toBeVisible();
}

// ------------------------------------------------------------------ API com sessão do painel

/** Sessão `panel` aberta pela API: o contexto guarda o cookie; o token vai em cada escrita. */
export interface ApiSession {
  readonly suite: Suite;
  readonly request: APIRequestContext;
  readonly csrfToken: string;
  readonly user: { id: number; username: string; displayName: string };
  readonly mustChangePassword: boolean;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const originOf = (suite: Suite) => `http://localhost:${SUITES[suite].port}`;

async function newContext(suite: Suite): Promise<APIRequestContext> {
  // o `Origin` é conferido em toda escrita (igual a NEXHUB_PUBLIC_ORIGIN da instalação de teste)
  return request.newContext({ baseURL: originOf(suite), extraHTTPHeaders: { Origin: originOf(suite) } });
}

async function failure(method: string, path: string, res: { status(): number; text(): Promise<string> }) {
  return new Error(`e2e helpers: ${method} ${path} → ${res.status()} ${(await res.text()).slice(0, 600)}`);
}

/**
 * Entra pela API (`POST /api/v1/auth/login`): busca antes um par CSRF pré-sessão novo
 * (`GET /auth/csrf`, T051; o contexto guarda o cookie) e envia `X-CSRF-Token`.
 */
export async function apiLogin(suite: Suite, username: string, password: string): Promise<ApiSession> {
  const ctx = await newContext(suite);
  try {
    const pre = await ctx.get("/api/v1/auth/csrf");
    if (pre.status() !== 200) throw await failure("GET", "/auth/csrf", pre);
    const { csrfToken: preToken } = (await pre.json()) as { csrfToken: string };
    const res = await ctx.post("/api/v1/auth/login", {
      data: { username, password },
      headers: { "X-CSRF-Token": preToken },
    });
    if (res.status() !== 200) throw await failure("POST", "/auth/login", res);
    const body = (await res.json()) as {
      user: ApiSession["user"];
      csrfToken: string;
      mustChangePassword: boolean;
    };
    return {
      suite,
      request: ctx,
      csrfToken: body.csrfToken,
      user: body.user,
      mustChangePassword: body.mustChangePassword,
    };
  } catch (e) {
    await ctx.dispose();
    throw e;
  }
}

/** Abre uma sessão pela API, roda `fn` e encerra o contexto (o cookie some com ele). */
export async function withApi<T>(
  suite: Suite,
  username: string,
  password: string,
  fn: (s: ApiSession) => Promise<T>,
): Promise<T> {
  const s = await apiLogin(suite, username, password);
  try {
    return await fn(s);
  } finally {
    await s.request.dispose();
  }
}

/** Sessão do administrador (a senha muda em auth.spec.ts e users.spec.ts: passe a atual). */
export function withAdminApi<T>(
  suite: Suite,
  fn: (s: ApiSession) => Promise<T>,
  password = E2E_ADMIN.password,
): Promise<T> {
  return withApi(suite, E2E_ADMIN.username, password, fn);
}

/**
 * Chamada à API `/api/v1` com a sessão: JSON no corpo, `X-CSRF-Token` nas escritas e erro com
 * método, rota, status e corpo em qualquer resposta fora de 2xx.
 */
export async function api<T = unknown>(
  s: ApiSession,
  method: Method,
  path: string,
  body?: unknown,
  opts: { raw?: Buffer; contentType?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["X-CSRF-Token"] = s.csrfToken;
  if (opts.raw) headers["Content-Type"] = opts.contentType ?? "application/octet-stream";
  const res = await s.request.fetch(`/api/v1${path}`, {
    method,
    headers,
    ...(opts.raw ? { data: opts.raw } : body === undefined ? {} : { data: body }),
  });
  if (res.status() < 200 || res.status() > 299) throw await failure(method, path, res);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/**
 * Procura um item numa lista paginada (`{ items, total }`), página por página, sem depender do
 * que a busca `q` da rota alcança (título, endereço, sigla…): os dados dos e2e são poucos.
 */
async function findPaged<T>(
  s: ApiSession,
  path: string,
  match: (item: T) => boolean,
): Promise<T | undefined> {
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; ; page++) {
    const res = await api<{ items: T[]; total: number }>(s, "GET", `${path}${sep}page=${page}&pageSize=100`);
    const found = res.items.find(match);
    if (found) return found;
    if (res.items.length === 0 || page * 100 >= res.total) return undefined;
  }
}

// ------------------------------------------------------------------ perfis, áreas e contas

/** Perfis usados nos e2e: Editor e Autor vêm da semente da 001; os outros dois, dos ajudantes. */
export const E2E_PROFILES = {
  editor: "Editor",
  author: "Autor",
  editorComunicacao: "Editor Comunicação",
  common: "Conta comum",
} as const;

type Action = "view" | "create" | "edit" | "delete" | "publish";
export interface PermissionInput {
  resource: string;
  action: Action;
  scope: "own" | "all";
  /** omitido = todas as áreas */
  areaIds?: number[];
}

/** Garante a área com esse nome (ativa; reativa se estiver desativada) e devolve o id. */
export async function ensureArea(s: ApiSession, name: string): Promise<number> {
  const { items } = await api<{
    items: Array<{ id: number; name: string; active: boolean; version: number }>;
  }>(s, "GET", "/areas");
  const found = items.find((a) => a.name.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"));
  if (found) {
    if (!found.active) await api(s, "PATCH", `/areas/${found.id}`, { active: true, version: found.version });
    return found.id;
  }
  return (await api<{ id: number }>(s, "POST", "/areas", { name })).id;
}

/**
 * Cria (ou reaproveita, pelo nome) um perfil e grava a matriz dada, substituindo a anterior.
 * `permissions: []` dá um perfil sem nenhuma permissão no painel (a conta comum do site).
 */
export async function createProfile(
  s: ApiSession,
  input: { name: string; description?: string; permissions: PermissionInput[] },
): Promise<{ id: number; name: string }> {
  const { items } = await api<{ items: Array<{ id: number; name: string; version: number }> }>(
    s,
    "GET",
    "/roles",
  );
  const lower = input.name.toLocaleLowerCase("pt-BR");
  let role = items.find((r) => r.name.toLocaleLowerCase("pt-BR") === lower);
  if (!role) {
    role = await api<{ id: number; name: string; version: number }>(s, "POST", "/roles", {
      name: input.name,
      description: input.description ?? "",
    });
  }
  await api(s, "PUT", `/roles/${role.id}`, {
    name: input.name,
    description: input.description ?? "",
    permissions: input.permissions.map((p) => ({
      resource: p.resource,
      action: p.action,
      scope: p.scope,
      allAreas: p.areaIds === undefined,
      areaIds: p.areaIds ?? [],
    })),
    version: role.version,
  });
  return { id: role.id, name: input.name };
}

/** Área do "Editor Comunicação" (quickstart, cenários de área). */
export const E2E_AREA_COMUNICACAO = "Comunicação";

/**
 * Perfil "Editor Comunicação": todas as ações de `site.pages` restritas à área "Comunicação"
 * (criada se faltar). Devolve o perfil e o id da área.
 */
export async function createEditorComunicacaoProfile(s: ApiSession) {
  const areaId = await ensureArea(s, E2E_AREA_COMUNICACAO);
  const actions: Action[] = ["view", "create", "edit", "delete", "publish"];
  const role = await createProfile(s, {
    name: E2E_PROFILES.editorComunicacao,
    description: "Páginas do site só da área Comunicação.",
    permissions: actions.map((action) => ({
      resource: "site.pages",
      action,
      scope: "all",
      areaIds: [areaId],
    })),
  });
  return { ...role, areaId };
}

/** Perfil sem permissões no painel, para a conta comum que entra no site (FR-037b). */
export function createCommonProfile(s: ApiSession) {
  return createProfile(s, {
    name: E2E_PROFILES.common,
    description: "Conta comum: entra no site, sem acesso ao painel.",
    permissions: [],
  });
}

export interface E2EAccount {
  username: string;
  displayName: string;
  /** nome do perfil */
  role: string;
  /** senha definitiva (a inicial é trocada pelo ajudante, como na troca obrigatória) */
  password: string;
}

/** Contas das histórias da 002 (quickstart, "Pré-requisitos"). */
export const E2E_ACCOUNTS = {
  editor: {
    username: "editor.e2e",
    displayName: "Edu Editor",
    role: E2E_PROFILES.editor,
    password: "jabuticaba-no-quintal-42",
  },
  author: {
    username: "autor.e2e",
    displayName: "Alice Autora",
    role: E2E_PROFILES.author,
    password: "pitanga-na-calcada-17",
  },
  editorComunicacao: {
    username: "editor.comunicacao.e2e",
    displayName: "Carla Comunicação",
    role: E2E_PROFILES.editorComunicacao,
    password: "caju-amarelo-na-feira-63",
  },
  siteUser: {
    username: "leitor.site.e2e",
    displayName: "Sérgio do Site",
    role: E2E_PROFILES.common,
    password: "goiaba-vermelha-no-pe-28",
  },
} as const satisfies Record<string, E2EAccount>;

/**
 * Cria (ou reaproveita, pelo usuário) uma conta com o perfil pelo nome e já faz a troca
 * obrigatória da senha inicial pela definitiva, entrando como ela pela API. Uma conta que já
 * existe não é alterada (a senha definitiva continua a de quando foi criada).
 */
export async function createUser(
  s: ApiSession,
  account: E2EAccount,
): Promise<{ id: number; username: string }> {
  const { items } = await api<{ items: Array<{ id: number; username: string }> }>(
    s,
    "GET",
    `/users?q=${encodeURIComponent(account.username)}&pageSize=100`,
  );
  const existing = items.find((u) => u.username === account.username);
  if (existing) return existing;

  const options = await api<{ items: Array<{ id: number; name: string }> }>(s, "GET", "/users/role-options");
  const role = options.items.find((r) => r.name === account.role);
  if (!role) throw new Error(`e2e helpers: perfil "${account.role}" não existe (crie-o antes)`);
  const initial = `inicial-${account.password}`;
  const user = await api<{ id: number; username: string }>(s, "POST", "/users", {
    username: account.username,
    displayName: account.displayName,
    roleId: role.id,
    password: initial,
  });
  await withApi(s.suite, account.username, initial, async (own) => {
    if (own.mustChangePassword)
      await api(own, "POST", "/auth/password", { currentPassword: initial, newPassword: account.password });
  });
  return { id: user.id, username: user.username };
}

/**
 * Perfis e contas das histórias: "Editor Comunicação", "Conta comum" e as quatro contas de
 * {@link E2E_ACCOUNTS}. Devolve os ids das contas e a área "Comunicação".
 */
export async function seedAccounts(s: ApiSession) {
  const { areaId } = await createEditorComunicacaoProfile(s);
  await createCommonProfile(s);
  const ids: Record<keyof typeof E2E_ACCOUNTS, number> = {
    editor: 0,
    author: 0,
    editorComunicacao: 0,
    siteUser: 0,
  };
  for (const key of Object.keys(E2E_ACCOUNTS) as Array<keyof typeof E2E_ACCOUNTS>)
    ids[key] = (await createUser(s, E2E_ACCOUNTS[key])).id;
  return { users: ids, comunicacaoAreaId: areaId };
}

// ------------------------------------------------------------------ páginas e globais

export interface PublishedPage {
  id: number;
  slug: string;
  version: number;
  liveVersion: number;
}

/**
 * Publica uma página pela API (`POST /site/pages`, `PUT …/draft`, `POST …/publish`). Se o
 * endereço já existe, troca o rascunho pelo documento dado e publica de novo. `loginOnly` cria
 * uma página "somente com login" (FR-037a); `areaId` é obrigatório para perfis restritos a áreas.
 */
export async function publishPage(
  s: ApiSession,
  input: { title: string; slug: string; doc?: Doc; loginOnly?: boolean; areaId?: number },
): Promise<PublishedPage> {
  let id = (await findPaged<{ id: number; slug: string }>(s, "/site/pages", (p) => p.slug === input.slug))
    ?.id;
  if (id === undefined) {
    id = (
      await api<{ id: number }>(s, "POST", "/site/pages", {
        title: input.title,
        slug: input.slug,
        ...(input.areaId === undefined ? {} : { areaId: input.areaId }),
      })
    ).id;
  }
  const current = await api<{ version: number }>(s, "GET", `/site/pages/${id}`);
  const saved = await api<{ version: number; rev: number }>(s, "PUT", `/site/pages/${id}/draft`, {
    title: input.title,
    loginOnly: input.loginOnly ?? false,
    ...(input.areaId === undefined ? {} : { areaId: input.areaId }),
    doc: input.doc ?? pageDoc(),
    version: current.version,
  });
  const published = await api<{ version: number; liveVersion: number }>(
    s,
    "POST",
    `/site/pages/${id}/publish`,
    {
      version: saved.version,
      draftRev: saved.rev,
    },
  );
  return { id, slug: input.slug, ...published };
}

export type GlobalKey = "nav" | "header" | "footer";

/**
 * Publica o menu, o cabeçalho ou o rodapé pela API (`PUT /site/globals/:key/draft` e
 * `POST …/publish`). Sem `doc`, usa os documentos padrão de site-docs.ts.
 */
export async function publishGlobal(
  s: ApiSession,
  key: GlobalKey,
  doc?: Doc | NavDoc,
): Promise<{ version: number; liveVersion: number }> {
  const body = doc ?? (key === "nav" ? navDoc() : key === "header" ? headerDoc() : footerDoc());
  const current = await api<{ version: number }>(s, "GET", `/site/globals/${key}`);
  const saved = await api<{ version: number; rev: number }>(s, "PUT", `/site/globals/${key}/draft`, {
    doc: body,
    version: current.version,
  });
  return api(s, "POST", `/site/globals/${key}/publish`, { version: saved.version, draftRev: saved.rev });
}

// ------------------------------------------------------------------ imagens

/** PNG RGB válido de cor sólida, montado em memória (sem arquivo de fixture). */
export function solidPng(width: number, height: number, rgb: readonly [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // profundidade
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Envia uma imagem (`POST /site/images`); o mesmo conteúdo devolve a imagem já existente. */
export async function uploadImage(s: ApiSession, bytes: Buffer = solidPng(160, 90, [58, 63, 184])) {
  return api<{ id: number; src: string; width: number; height: number }>(
    s,
    "POST",
    "/site/images",
    undefined,
    {
      raw: bytes,
    },
  );
}

// ------------------------------------------------------------------ página "todos os blocos"

/** Endereço da página de referência com todos os blocos (SC-005; axe da US2 e da US6). */
export const ALL_BLOCKS_SLUG = "todos-os-blocos";

const isRegistered = (type: string) => (NODE_TYPES as readonly string[]).includes(type);

/**
 * Documento da página de referência: todos os tipos do registro, com os estilos do `StyleSpec`
 * (fundo por token e hex, imagem de fundo com véu, texto, espaçamentos, borda, cantos, sombra e
 * ocultação por tamanho). Confere a validação de publicação, o contraste com o tema da semente e
 * que nenhum tipo registrado ficou de fora (um bloco novo no registro obriga a incluí-lo aqui).
 * O bloco `Directory` entra quando estiver registrado (US4), com `categoryIds` vazio = todas.
 */
export function allBlocksDoc(imageId: number): Doc {
  const sm = { y: "4", x: "4" } as const;
  const nodes: DocNode[] = [
    sectionNode(
      [
        [
          textNode("Página de referência com todos os blocos", {
            style: { text: { size: "2xl", align: "center" }, margin: { bottom: "4" } },
          }),
          imageNode(imageId, "Retângulo azul de exemplo", { style: { radius: "lg", shadow: "sm" } }),
          tableNode("Ramais de exemplo", { style: { border: { width: "1", color: { token: "primary" } } } }),
        ],
        [
          buttonNode("Botão principal", urlLink("https://protocolo.exemplo.org"), "primary", {
            style: { radius: "full", shadow: "md" },
          }),
          buttonNode("Botão secundário", urlLink("https://exemplo.gov.br/servicos"), "secondary"),
          linkBarNode(
            "Acesso rápido",
            [
              { label: "Portal", link: urlLink() },
              { label: "Transparência", link: urlLink("https://exemplo.gov.br/transparencia") },
            ],
            { style: { border: { width: "2", color: { token: "secondary" } }, radius: "md", padding: sm } },
          ),
        ],
      ],
      {
        label: "Blocos de conteúdo",
        style: {
          bg: { color: { token: "surface-alt" } },
          padding: { y: "8", x: "4" },
          margin: { bottom: "6" },
        },
      },
    ),
    sectionNode([[textNode("Seção com o fundo da cor primária e texto automático.")]], {
      label: "Fundo primário",
      style: { bg: { color: { token: "primary" } }, padding: { y: "6" }, text: { align: "center" } },
    }),
    gridNode(
      [
        buttonNode("Serviço A", urlLink("https://exemplo.gov.br/a")),
        textNode("Cartão com fundo e texto em hexadecimal", {
          style: {
            bg: { color: { hex: "#fff7e6" } },
            text: { color: { hex: "#3d2600" }, size: "sm" },
            padding: sm,
            radius: "sm",
          },
        }),
        imageNode(imageId, "Imagem escondida no celular", { responsive: { hide: { mobile: true } } }),
        textNode("Texto escondido no computador", { responsive: { hide: { desktop: true } } }),
      ],
      "Serviços em grade",
      { style: { padding: { y: "6" }, shadow: "lg" } },
    ),
    sectionNode(
      [[textNode("Texto sobre imagem de fundo com véu escuro", { style: { text: { size: "xl" } } })]],
      {
        label: "Imagem de fundo",
        style: {
          bg: {
            image: {
              imageId,
              fit: "cover",
              position: "center",
              overlay: { color: { token: "black" }, opacity: 90 },
            },
          },
          text: { color: { token: "white" } },
          padding: { y: "12" },
        },
      },
    ),
    sectionNode(
      [[siteLogoNode(imageId)], [footerContactsNode("Fale conosco")], [textNode("Bloco de texto final")]],
      { label: "Logo e contatos", style: { margin: { top: "6" }, radius: "none", shadow: "none" } },
    ),
  ];
  if (isRegistered("Directory")) {
    nodes.push(
      sectionNode(
        [
          [
            {
              id: nodeId("dir"),
              type: "Directory" as NodeType,
              props: {
                title: "Diretório",
                kinds: ["department", "system"],
                categoryIds: [],
                searchPlaceholder: "Buscar setor ou sistema",
              },
            },
          ],
        ],
        { label: "Diretório" },
      ),
    );
  }
  const doc = buildDoc("page", nodes);
  const problems = checkDocContrast(doc, themePalette(THEME_SEED));
  if (problems.length > 0)
    throw new Error(`e2e helpers: contraste na página "todos os blocos": ${JSON.stringify(problems[0])}`);
  const used = new Set<string>();
  const visit = (list: DocNode[]) => {
    for (const n of list) {
      used.add(n.type);
      if (n.children) visit(n.children);
    }
  };
  visit(doc.nodes);
  const missing = NODE_TYPES.filter((t) => !used.has(t));
  if (missing.length > 0)
    throw new Error(
      `e2e helpers: blocos registrados fora da página "todos os blocos": ${missing.join(", ")}`,
    );
  return doc;
}

/**
 * Publica a página de referência "todos os blocos" (SC-005), com uma imagem enviada pela API.
 * Quando o bloco `Directory` está registrado (US4), preenche antes o diretório
 * ({@link seedDirectory}) para o bloco mostrar dados.
 */
export async function publishAllBlocksPage(
  s: ApiSession,
  input: { slug?: string; title?: string } = {},
): Promise<PublishedPage> {
  if (isRegistered("Directory")) await seedDirectory(s);
  const image = await uploadImage(s);
  return publishPage(s, {
    title: input.title ?? "Todos os blocos",
    slug: input.slug ?? ALL_BLOCKS_SLUG,
    doc: allBlocksDoc(image.id),
  });
}

// ------------------------------------------------------------------ diretório

/** Dados do diretório preenchido: duas categorias de cada tipo, departamentos e sistemas. */
export const E2E_DIRECTORY = {
  departmentCategories: ["Secretarias", "Atendimento"],
  systemCategories: ["Sistemas internos", "Serviços on-line"],
  departments: [
    {
      acronym: "SEAD",
      name: "Secretaria de Administração",
      category: "Secretarias",
      parent: null,
      phone: "(61) 3333-1000",
      extension: "1000",
      email: "sead@exemplo.gov.br",
      location: "Bloco A, 2º andar",
      hours: "Segunda a sexta, das 8h às 18h",
      manager: "Maria Gestora",
    },
    {
      acronym: "SEAD/RH",
      name: "Recursos Humanos",
      category: "Secretarias",
      parent: "SEAD",
      phone: "(61) 3333-1010",
      extension: "1010",
      email: "rh@exemplo.gov.br",
      location: "Bloco A, sala 210",
      hours: "Segunda a sexta, das 9h às 17h",
      manager: "João Pessoal",
    },
    {
      acronym: "CAC",
      name: "Central de Atendimento ao Cidadão",
      category: "Atendimento",
      parent: null,
      phone: "(61) 3333-2000",
      extension: "2000",
      email: "atendimento@exemplo.gov.br",
      location: "Térreo",
      hours: "Segunda a sexta, das 7h às 19h",
      manager: "Ana Atendente",
    },
  ],
  systems: [
    {
      name: "Protocolo Eletrônico",
      url: "https://protocolo.exemplo.org",
      category: "Sistemas internos",
      department: "SEAD",
      description: "Abertura e acompanhamento de processos.",
      internal: true,
    },
    {
      name: "Portal do Servidor",
      url: "https://servidor.exemplo.gov.br",
      category: "Sistemas internos",
      department: "SEAD/RH",
      description: "Contracheque, férias e dados funcionais.",
      internal: true,
    },
    {
      name: "Agendamento On-line",
      url: "https://agenda.exemplo.gov.br",
      category: "Serviços on-line",
      department: "CAC",
      description: "Agende o atendimento presencial.",
      internal: false,
    },
  ],
} as const;

type CategoryKind = "department" | "system";

async function ensureCategory(s: ApiSession, kind: CategoryKind, name: string): Promise<number> {
  const { items } = await api<{ items: Array<{ id: number; name: string }> }>(
    s,
    "GET",
    `/directory/categories?kind=${kind}`,
  );
  const found = items.find((c) => c.name.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"));
  if (found) return found.id;
  return (await api<{ id: number }>(s, "POST", "/directory/categories", { kind, name })).id;
}

async function findIn(
  s: ApiSession,
  collection: "departments" | "systems",
  match: (item: Record<string, unknown>) => boolean,
): Promise<number | undefined> {
  return (await findPaged<Record<string, unknown> & { id: number }>(s, `/directory/${collection}`, match))
    ?.id;
}

/**
 * Preenche o diretório pela API (`/directory/categories`, `/departments` e `/systems`) com
 * {@link E2E_DIRECTORY}: categorias, departamentos (um com departamento superior) e sistemas
 * internos e externos, todos ativos. Reaproveita o que já existe (pelo nome ou pela sigla).
 */
export async function seedDirectory(s: ApiSession) {
  const categories: Record<string, number> = {};
  for (const name of E2E_DIRECTORY.departmentCategories)
    categories[name] = await ensureCategory(s, "department", name);
  for (const name of E2E_DIRECTORY.systemCategories)
    categories[name] = await ensureCategory(s, "system", name);

  const departments: Record<string, number> = {};
  for (const [position, d] of E2E_DIRECTORY.departments.entries()) {
    const sameAcronym = (i: Record<string, unknown>) =>
      typeof i.acronym === "string" && i.acronym.toLowerCase() === d.acronym.toLowerCase();
    let id = await findIn(s, "departments", sameAcronym);
    if (id === undefined) {
      const parentId = d.parent === null ? null : departments[d.parent];
      if (parentId === undefined) throw new Error(`e2e helpers: departamento superior "${d.parent}" ausente`);
      id = (
        await api<{ id: number }>(s, "POST", "/directory/departments", {
          name: d.name,
          acronym: d.acronym,
          parentId,
          categoryId: categories[d.category],
          phone: d.phone,
          extension: d.extension,
          email: d.email,
          location: d.location,
          hours: d.hours,
          manager: d.manager,
          position,
          active: true,
        })
      ).id;
    }
    departments[d.acronym] = id;
  }

  const systems: Record<string, number> = {};
  for (const [position, sys] of E2E_DIRECTORY.systems.entries()) {
    const sameName = (i: Record<string, unknown>) =>
      typeof i.name === "string" && i.name.toLocaleLowerCase("pt-BR") === sys.name.toLocaleLowerCase("pt-BR");
    let id = await findIn(s, "systems", sameName);
    if (id === undefined) {
      id = (
        await api<{ id: number }>(s, "POST", "/directory/systems", {
          name: sys.name,
          url: sys.url,
          categoryId: categories[sys.category],
          description: sys.description,
          departmentId: departments[sys.department],
          internal: sys.internal,
          position,
          active: true,
        })
      ).id;
    }
    systems[sys.name] = id;
  }
  return { categories, departments, systems };
}
