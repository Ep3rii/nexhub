// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { build, type Rollup } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publicShell, SW_BYPASS_PREFIXES, SW_FILE } from "../pwa/plugin.ts";

type OutputBundle = Rollup.OutputBundle;
type OutputChunk = Rollup.OutputChunk;
type RollupOutput = Rollup.RollupOutput;

// T101/T109 (research R16, FR-041, FR-037c): build real do Vite numa pasta temporária; o
// `sw.js` gerado roda numa sandbox com `self`, `caches` e `fetch` de mentira.

const webRoot = join(import.meta.dirname, "..");
const ORIGIN = "https://intranet.exemplo";
const CSP = "default-src 'self'; script-src 'self' 'nonce-abc123'";
const SHELL_HTML = '<!doctype html><html lang="pt-BR"><script nonce="abc123"></script></html>';
/** Bibliotecas só do construtor e do painel (R4): nenhuma pode entrar no pré-cache. */
const BUILDER_VENDOR =
  /node_modules\/(@dnd-kit|prosemirror-|orderedmap|rope-sequence|w3c-keyname|radix-ui|lucide-react)/;

let outDir: string;
let bundle: OutputBundle;

const norm = (id: string) => id.replaceAll("\\", "/");
const isAdmin = (id: string) => norm(id).includes("/src/admin/");

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "nexhub-web-pwa-"));
  // o Vitest roda com NODE_ENV=test: o build aqui tem de ser o de produção, como no pacote
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const result = (await build({
    root: webRoot,
    configFile: join(webRoot, "vite.config.ts"),
    mode: "production",
    logLevel: "silent",
    build: { outDir, emptyOutDir: true },
  })) as RollupOutput | RollupOutput[];
  process.env.NODE_ENV = previousEnv;
  const output = Array.isArray(result) ? result[0] : result;
  bundle = Object.fromEntries((output as RollupOutput).output.map((f) => [f.fileName, f])) as OutputBundle;
}, 120_000);

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

const swSource = () => readFileSync(join(outDir, SW_FILE), "utf8");
const precache = () => JSON.parse(/const PRECACHE = (\[.*\]);/.exec(swSource())?.[1] ?? "null") as string[];

// ---------------------------------------------------------------------------------------------
// Sandbox do service worker

type Listener = (event: Record<string, unknown>) => void;

interface FakeCache {
  entries: Map<string, Response>;
  addAll(urls: string[]): Promise<void>;
  put(key: string, res: Response): Promise<void>;
}

interface Sandbox {
  listeners: Map<string, Listener>;
  stores: Map<string, FakeCache>;
  fetched: { url: string; init?: RequestInit }[];
  /** Liga e desliga a "rede". */
  online: boolean;
  /** Resposta de `/` na rede (para testar a recusa sem CSP). */
  shellHeaders: Record<string, string>;
}

const keyOf = (input: unknown) => {
  const raw = typeof input === "string" ? input : (input as { url: string }).url;
  const url = new URL(raw, ORIGIN);
  return url.origin === ORIGIN ? url.pathname : url.href;
};

function loadServiceWorker(oldCaches: string[] = []): Sandbox {
  const box: Sandbox = {
    listeners: new Map(),
    stores: new Map(),
    fetched: [],
    online: true,
    shellHeaders: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": CSP },
  };
  const fakeFetch = async (input: unknown, init?: RequestInit) => {
    const url = keyOf(input);
    box.fetched.push({ url, init });
    if (!box.online) throw new TypeError("Failed to fetch");
    if (url === "/") return new Response(SHELL_HTML, { status: 200, headers: box.shellHeaders });
    return new Response(`conteúdo de ${url}`, { status: 200 });
  };
  const openCache = (name: string): FakeCache => {
    let store = box.stores.get(name);
    if (!store) {
      const entries = new Map<string, Response>();
      store = {
        entries,
        async addAll(urls) {
          for (const u of urls) entries.set(keyOf(u), await fakeFetch(u));
        },
        async put(key, res) {
          entries.set(keyOf(key), res);
        },
      };
      box.stores.set(name, store);
    }
    return store;
  };
  for (const name of oldCaches) openCache(name);
  const caches = {
    open: async (name: string) => openCache(name),
    keys: async () => [...box.stores.keys()],
    delete: async (name: string) => box.stores.delete(name),
    match: async (input: unknown, opts?: { cacheName?: string }) => {
      const stores = opts?.cacheName ? [box.stores.get(opts.cacheName)] : [...box.stores.values()];
      for (const s of stores) {
        const hit = s?.entries.get(keyOf(input));
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => box.listeners.set(type, fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  runInNewContext(swSource(), { self, caches, fetch: fakeFetch, Response, URL, console });
  return box;
}

async function lifecycle(box: Sandbox, type: "install" | "activate") {
  let pending: Promise<unknown> | undefined;
  box.listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => (pending = p) });
  await pending;
}

/** Dispara um `fetch`; devolve a resposta do service worker ou `null` se ele não interceptou. */
async function dispatch(box: Sandbox, path: string, mode: RequestMode = "no-cors", method = "GET") {
  let responded: Promise<Response> | undefined;
  box.listeners.get("fetch")?.({
    request: { url: new URL(path, ORIGIN).href, mode, method },
    respondWith: (p: Promise<Response>) => (responded = p),
  });
  return responded ? await responded : null;
}

const versionCache = (box: Sandbox) =>
  [...box.stores.keys()].find((k) => /^nexhub-shell-[0-9a-f]{16}$/.test(k));

// ---------------------------------------------------------------------------------------------

describe("pré-cache do PWA (T101, R16)", () => {
  it("não contém /api/, /media/ nem /site-css/", () => {
    const list = precache();
    expect(list.length).toBeGreaterThan(0);
    expect(SW_BYPASS_PREFIXES).toEqual(["/api/", "/media/", "/site-css/"]);
    for (const prefix of SW_BYPASS_PREFIXES) expect(list.filter((u) => u.startsWith(prefix))).toEqual([]);
  });

  it("não contém chunks do painel nem do construtor", () => {
    const list = precache();
    const chunks = Object.values(bundle).filter((f): f is OutputChunk => f.type === "chunk");
    const banned = chunks.filter((c) =>
      c.moduleIds.some((id) => isAdmin(id) || BUILDER_VENDOR.test(norm(id))),
    );
    expect(banned.length).toBeGreaterThan(0); // o painel e o construtor existem no build
    for (const c of banned) {
      expect(list).not.toContain(`/${c.fileName}`);
      for (const css of c.viteMetadata?.importedCss ?? []) {
        // CSS compartilhado com o casco público pode entrar; o exclusivo do painel, não
        const sharedWithShell = publicShell(bundle).some((s) => s.viteMetadata?.importedCss.has(css));
        if (!sharedWithShell) expect(list).not.toContain(`/${css}`);
      }
    }
  });

  it("é exatamente o casco público (publicShell), seu CSS e os ícones", () => {
    const expected = new Set<string>();
    for (const c of publicShell(bundle)) {
      expected.add(`/${c.fileName}`);
      for (const css of c.viteMetadata?.importedCss ?? []) expected.add(`/${css}`);
    }
    const list = precache();
    expect(list.filter((u) => !u.startsWith("/icons/")).sort()).toEqual([...expected].sort());
    // nenhuma rota de página (`/`, `/p/...`) nem HTML no pré-cache: o casco offline vem à parte
    expect(list.filter((u) => u === "/" || u.endsWith(".html") || u.startsWith("/p/"))).toEqual([]);
    for (const u of list) expect(existsSync(join(outDir, u))).toBe(true);
  });
});

describe("service worker (T101, T109, R16)", () => {
  it("não intercepta /api/, /media/ nem /site-css/, nem na navegação nem sem rede", async () => {
    const box = loadServiceWorker();
    await lifecycle(box, "install");
    await lifecycle(box, "activate");
    box.online = false;
    const paths = [
      "/api/v1/public/pages/home",
      "/api/v1/public/chrome",
      "/media/site/abc123.webp",
      "/site-css/page-7-3.css",
      "/site-css/theme.css",
    ];
    for (const path of paths) {
      for (const mode of ["navigate", "no-cors", "cors", "same-origin"] as RequestMode[]) {
        expect(await dispatch(box, path, mode), `${mode} ${path}`).toBeNull();
      }
    }
  });

  it("ignora outros métodos e outras origens", async () => {
    const box = loadServiceWorker();
    const asset = precache()[0] as string;
    expect(await dispatch(box, asset, "no-cors", "POST")).toBeNull();
    expect(await dispatch(box, "https://outro.exemplo/x.js")).toBeNull();
  });

  it("a instalação guarda só o pré-cache e o casco `/`, com o cabeçalho CSP", async () => {
    const box = loadServiceWorker();
    await lifecycle(box, "install");
    const name = versionCache(box) as string;
    const store = box.stores.get(name) as FakeCache;
    expect([...store.entries.keys()].sort()).toEqual([...precache(), "/"].sort());
    const shell = store.entries.get("/") as Response;
    expect(shell.headers.get("Content-Security-Policy")).toBe(CSP);
    // o casco é buscado sem cache HTTP, sem cookies e sem seguir redirecionamento
    const shellFetch = box.fetched.find((f) => f.url === "/");
    expect(shellFetch?.init).toMatchObject({ cache: "no-store", credentials: "omit", redirect: "error" });
    for (const f of box.fetched) {
      for (const prefix of SW_BYPASS_PREFIXES) expect(f.url.startsWith(prefix)).toBe(false);
    }
  });

  it("a instalação falha se `/` vier sem CSP (sem fallback offline quebrado)", async () => {
    const box = loadServiceWorker();
    box.shellHeaders = { "Content-Type": "text/html" };
    await expect(lifecycle(box, "install")).rejects.toThrow(/CSP/);
  });

  it("sem rede, a navegação recebe o index.html e a CSP guardados, com o mesmo nonce", async () => {
    const box = loadServiceWorker();
    await lifecycle(box, "install");
    await lifecycle(box, "activate");
    box.online = false;
    for (const path of ["/", "/index.html", "/qualquer"]) {
      const res = (await dispatch(box, path, "navigate")) as Response;
      expect(res.status).toBe(200);
      const csp = res.headers.get("Content-Security-Policy") ?? "";
      const html = await res.text();
      expect(html).toBe(SHELL_HTML);
      const nonce = /nonce="([^"]+)"/.exec(html)?.[1];
      expect(csp).toContain(`'nonce-${nonce}'`);
    }
  });

  it("com rede, a navegação vem da rede e nada novo entra no cache", async () => {
    const box = loadServiceWorker();
    await lifecycle(box, "install");
    const store = box.stores.get(versionCache(box) as string) as FakeCache;
    const before = [...store.entries.keys()];
    const res = (await dispatch(box, "/", "navigate")) as Response;
    expect(res.status).toBe(200);
    expect(box.fetched.at(-1)?.url).toBe("/");
    expect([...store.entries.keys()]).toEqual(before);
  });

  it("o casco vem do cache; arquivos fora do pré-cache não são interceptados", async () => {
    const box = loadServiceWorker();
    await lifecycle(box, "install");
    box.online = false;
    const asset = precache()[0] as string;
    expect((await dispatch(box, asset))?.status).toBe(200);
    expect(await dispatch(box, "/assets/painel-desconhecido.js")).toBeNull();
  });

  it("a ativação apaga todo outro cache da origem (o Cache Storage fica só com o casco)", async () => {
    const box = loadServiceWorker(["nexhub-shell-0000000000000000", "outro-cache", "paginas"]);
    await lifecycle(box, "install");
    await lifecycle(box, "activate");
    expect([...box.stores.keys()]).toEqual([versionCache(box)]);
  });
});

// ---------------------------------------------------------------------------------------------
// Armazenamento local do casco público (T109, FR-041, R16)

/** Fontes próprias (apps/web/src e packages/shared/src) que o casco público carrega. */
function publicShellSources(): { file: string; code: string }[] {
  const files = new Set<string>();
  for (const c of publicShell(bundle)) {
    for (const id of c.moduleIds) {
      const file = norm(id).split("?")[0] as string;
      if (file.startsWith("\0") || file.includes("/node_modules/")) continue;
      if (!/\/(apps\/web\/src|packages\/shared\/src)\//.test(file)) continue;
      if (/\.(ts|tsx|js|jsx)$/.test(file) && existsSync(file)) files.add(file);
    }
  }
  return [...files].sort().map((file) => ({
    file,
    // sem comentários: a regra vale para o código
    code: readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:"'`])\/\/.*$/gm, "$1"),
  }));
}

describe("armazenamento local do casco público (T109, FR-041)", () => {
  it("só `nexhub.site.name` no localStorage; nada em sessionStorage, IndexedDB ou Cache Storage", () => {
    const sources = publicShellSources();
    expect(sources.some((s) => s.file.endsWith("/src/public/index.tsx"))).toBe(true);
    let uses = 0;
    for (const { file, code } of sources) {
      expect(code, file).not.toMatch(/\b(sessionStorage|indexedDB)\b/);
      expect(code, file).not.toMatch(/\bcaches\s*\./);
      expect(code, file).not.toMatch(/localStorage\s*(\[|\.\s*(clear|key)\b)/);
      for (const m of code.matchAll(/localStorage\s*\.\s*(\w+)\s*\(\s*([^,)]+)/g)) {
        uses++;
        const [, method, arg] = m as unknown as [string, string, string];
        expect(["getItem", "setItem", "removeItem"], `${file}: localStorage.${method}`).toContain(method);
        const key = arg.trim();
        if (key === '"nexhub.site.name"') continue;
        // constante declarada no próprio arquivo com o valor permitido
        const decl = new RegExp(`const\\s+${key}\\s*=\\s*"([^"]*)"`).exec(code);
        expect(decl?.[1], `${file}: chave ${key} do localStorage`).toBe("nexhub.site.name");
      }
    }
    expect(uses).toBeGreaterThan(0);
  });
});
