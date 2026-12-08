import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient, describeError, fileNameFromDisposition } from "./client.ts";

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function errorBody(code: string, extra: Record<string, unknown> = {}) {
  return { error: { code, message: "Mensagem do servidor.", ref: "ref-123", ...extra } };
}

function setup(response: Response | (() => Promise<Response>)) {
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
    typeof response === "function" ? response() : response,
  );
  const hooks = { onUnauthenticated: vi.fn(), onMustChangePassword: vi.fn(), onMaintenance: vi.fn() };
  const client = createApiClient({ fetch: fetch as unknown as typeof globalThis.fetch, ...hooks });
  const init = () => fetch.mock.calls[0]?.[1] as RequestInit & { headers: Record<string, string> };
  const url = () => String(fetch.mock.calls[0]?.[0]);
  return { client, fetch, hooks, init, url };
}

/** Esquema mínimo no formato aceito pelo cliente (`parse`), sem depender do zod aqui. */
const Item = {
  parse(v: unknown): { id: number } {
    const id = (v as { id?: unknown } | null)?.id;
    if (typeof id !== "number") throw new Error("inválido");
    return { id };
  },
};

async function catchErr(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("esperava erro");
}

describe("cliente HTTP", () => {
  it("valida a resposta com o esquema e monta a URL com a consulta", async () => {
    const t = setup(json(200, { id: 7 }));
    await expect(
      t.client.get("/users/7", Item, { query: { q: "a b", page: 2, vazio: "", nulo: null } }),
    ).resolves.toEqual({
      id: 7,
    });
    expect(t.url()).toBe("/api/v1/users/7?q=a+b&page=2");
    expect(t.init().credentials).toBe("same-origin");
  });

  it("envia X-CSRF-Token só em métodos que alteram estado", async () => {
    const t = setup(() => Promise.resolve(json(200, { id: 1 })));
    t.client.setCsrfToken("tok");
    await t.client.get("/x", Item);
    await t.client.post("/x", { a: 1 }, Item);
    const calls = t.fetch.mock.calls.map(
      (c) => (c[1] as RequestInit & { headers: Record<string, string> }).headers,
    );
    expect(calls[0]?.["X-CSRF-Token"]).toBeUndefined();
    expect(calls[1]?.["X-CSRF-Token"]).toBe("tok");
    expect(calls[1]?.["Content-Type"]).toBe("application/json");
  });

  it("204 devolve undefined", async () => {
    const t = setup(new Response(null, { status: 204 }));
    await expect(t.client.delete("/x/1")).resolves.toBeUndefined();
  });

  it("401 chama onUnauthenticated e descarta o token CSRF", async () => {
    const t = setup(json(401, errorBody("unauthenticated")));
    t.client.setCsrfToken("tok");
    const err = await catchErr(t.client.post("/x", {}, null));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("unauthenticated");
    expect(t.hooks.onUnauthenticated).toHaveBeenCalledOnce();
  });

  it("403 must_change_password chama onMustChangePassword; 403 comum não", async () => {
    const a = setup(json(403, errorBody("forbidden", { reason: "must_change_password" })));
    await catchErr(a.client.get("/x", Item));
    expect(a.hooks.onMustChangePassword).toHaveBeenCalledOnce();
    const b = setup(json(403, errorBody("forbidden")));
    const err = await catchErr(b.client.get("/x", Item));
    expect(err.message).toBe("Mensagem do servidor.");
    expect(b.hooks.onMustChangePassword).not.toHaveBeenCalled();
  });

  it("409 version_mismatch usa mensagem própria em pt-BR", async () => {
    const t = setup(json(409, errorBody("conflict", { reason: "version_mismatch" })));
    const err = await catchErr(t.client.patch("/x/1", { version: 1 }, Item));
    expect(err.reason).toBe("version_mismatch");
    expect(err.message).toMatch(/Outra pessoa alterou/);
    expect(describeError(err)).toEqual({ message: err.message, reference: "ref-123" });
  });

  it("503 chama onMaintenance", async () => {
    const t = setup(json(503, errorBody("maintenance")));
    expect((await catchErr(t.client.get("/x", Item))).code).toBe("maintenance");
    expect(t.hooks.onMaintenance).toHaveBeenCalledOnce();
  });

  it("400 traz os campos com erro; 429 traz retryAfterSeconds", async () => {
    const a = setup(json(400, errorBody("validation", { fields: { username: "Obrigatório" } })));
    expect((await catchErr(a.client.post("/x", {}, Item))).fields).toEqual({ username: "Obrigatório" });
    const b = setup(json(429, errorBody("locked", { retryAfterSeconds: 90 })));
    expect((await catchErr(b.client.post("/x", {}, Item))).retryAfterSeconds).toBe(90);
  });

  it("recusa de conteúdo do site: fields em lista e chaves extras (tema) chegam inteiras (T089)", async () => {
    const theme = { versionId: 9, doc: { colors: {} } };
    const issues = [{ path: "0.1", ratio: 2.1, minimum: 4.5, foreground: "#777777", background: "#ffffff" }];
    const t = setup(
      json(
        400,
        errorBody("validation", {
          reason: "contrast_insufficient",
          fields: issues,
          theme,
          ...JSON.parse('{"__proto__":{"poluido":true}}'),
        }),
      ),
    );
    const err = await catchErr(t.client.put("/site/pages/1/draft", {}, Item));
    expect(err.code).toBe("validation");
    expect(err.reason).toBe("contrast_insufficient");
    expect(err.message).toBe("Mensagem do servidor.");
    expect(err.ref).toBe("ref-123");
    expect(err.fields).toBeUndefined();
    expect(err.issues).toEqual(issues);
    expect(err.details?.theme).toEqual(theme);
    expect(({} as Record<string, unknown>).poluido).toBeUndefined();
  });

  it("keepalive só quando pedido (salvamento ao fechar a aba, T089)", async () => {
    const t = setup(() => Promise.resolve(json(200, { id: 1 })));
    await t.client.put("/x", { a: 1 }, Item, { keepalive: true });
    await t.client.put("/x", { a: 1 }, Item);
    expect(t.fetch.mock.calls[0]?.[1]?.keepalive).toBe(true);
    expect(t.fetch.mock.calls[1]?.[1]?.keepalive).toBeUndefined();
  });

  it("fields em lista (recusas de conteúdo do site) chega em issues, com reason e mensagem", async () => {
    const issue = { path: "nodes.0", ratio: 2.1, minimum: 4.5, foreground: "#777777", background: "#ffffff" };
    const a = setup(json(400, errorBody("validation", { reason: "contrast_insufficient", fields: [issue] })));
    const e = await catchErr(a.client.post("/x", {}, Item));
    expect(e.code).toBe("validation");
    expect(e.reason).toBe("contrast_insufficient");
    expect(e.message).toBe("Mensagem do servidor.");
    expect(e.ref).toBe("ref-123");
    expect(e.fields).toBeUndefined();
    expect(e.issues).toEqual([issue]);
  });

  it("erro sem corpo padronizado vira mensagem genérica com o X-Request-Id", async () => {
    const t = setup(
      new Response("<html>Bad Gateway</html>", { status: 502, headers: { "x-request-id": "r9" } }),
    );
    const err = await catchErr(t.client.get("/x", Item));
    expect(err.code).toBe("internal");
    expect(err.ref).toBe("r9");
    expect(err.message).not.toContain("Bad Gateway");
  });

  it("falha de rede e resposta fora do esquema viram erros amigáveis", async () => {
    const a = setup(() => Promise.reject(new TypeError("Failed to fetch")));
    const net = await catchErr(a.client.get("/x", Item));
    expect(net.code).toBe("network");
    expect(net.message).toMatch(/conectar ao servidor/);
    const b = setup(json(200, { id: "não é número" }));
    expect((await catchErr(b.client.get("/x", Item))).code).toBe("bad_response");
  });

  it("cancelamento propaga o AbortError", async () => {
    const abort = new DOMException("cancelado", "AbortError");
    const t = setup(() => Promise.reject(abort));
    await expect(t.client.get("/x", Item)).rejects.toBe(abort);
  });

  it("describeError de erro desconhecido não vaza detalhes", () => {
    expect(describeError(new Error("SQLITE_BUSY at /srv/x"))).toEqual({
      message: "Ocorreu um erro inesperado. Tente novamente.",
      reference: undefined,
    });
  });
});

describe("nome do arquivo baixado (revisão T118 j)", () => {
  it("lê filename* (UTF-8) antes do nome simples", () => {
    expect(fileNameFromDisposition('attachment; filename="a.csv"')).toBe("a.csv");
    expect(fileNameFromDisposition("attachment; filename=b.nxbk")).toBe("b.nxbk");
    expect(
      fileNameFromDisposition(`attachment; filename="x.csv"; filename*=UTF-8''auditoria%20%C3%A9.csv`),
    ).toBe("auditoria é.csv");
    expect(fileNameFromDisposition(null)).toBeUndefined();
  });
});
