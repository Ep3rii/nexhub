import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { SESSION_CHANNEL } from "../../public/session.ts";
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx";
import {
  err,
  fakeFetch,
  flush,
  json,
  me,
  menuLabels,
  render,
  submitLogin,
  text,
  type,
  until,
} from "../test-utils.tsx";

describe("casca do painel", () => {
  it("sem sessão mostra o login; senha errada dá mensagem genérica e limpa a senha", async () => {
    fakeFetch({
      "GET /auth/me": () => json(401, err("unauthenticated")),
      "GET /auth/csrf": () => json(200, { csrfToken: "pre-1" }),
      "POST /auth/login": () => json(401, err("unauthenticated", { message: "Usuário ou senha inválidos." })),
    });
    const el = await render("/admin");
    expect(text(el)).toContain("Entrar no painel");
    expect(document.title).toBe("Entrar · Painel");
    expect(document.activeElement).toBe(el.querySelector('input[name="username"]'));

    await submitLogin(el, "admin", "errada");
    expect(text(el)).toContain("Usuário ou senha inválidos.");
    expect((el.querySelector('input[name="password"]') as HTMLInputElement).value).toBe("");
    expect(text(el)).not.toContain("Sua sessão terminou");
  });

  it("login certo abre o painel com nome, perfil e menu de administrador", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": [() => json(401, err("unauthenticated")), () => json(200, me())],
      "GET /auth/csrf": () => json(200, { csrfToken: "pre-1" }),
      "POST /auth/login": () =>
        json(200, { user: me().user, csrfToken: "csrf-1", mustChangePassword: false }),
    });
    const el = await render("/admin");
    await submitLogin(el, "admin", "Senha-Correta-2026");

    expect(text(el)).toContain("Olá, Ana Admin");
    expect(text(el)).toContain("(Administrador)");
    expect(menuLabels(el)).toEqual([
      "Início",
      "Páginas",
      "Aguardando publicação",
      "Imagens",
      "Menu",
      "Layout",
      "Departamentos",
      "Sistemas",
      "Categorias",
      "Usuários",
      "Perfis e permissões",
      "Áreas",
      "Backups",
      "Auditoria",
      "Configurações",
    ]);
    expect(el.querySelector('[aria-current="page"]')?.textContent).toBe("Início");
    const login = fetch.mock.calls.find(
      ([u, i]) => String(u).endsWith("/auth/login") && i?.method === "POST",
    );
    expect(JSON.parse(String(login?.[1]?.body))).toEqual({
      username: "admin",
      password: "Senha-Correta-2026",
    });
    // token CSRF pré-sessão (T051): buscado logo antes do envio e mandado no cabeçalho
    expect(new Headers(login?.[1]?.headers).get("x-csrf-token")).toBe("pre-1");
    const keys = fetch.mock.calls.map(
      ([u, i]) => `${i?.method ?? "GET"} ${new URL(String(u), "http://x").pathname}`,
    );
    expect(keys.indexOf("POST /api/v1/auth/login") - keys.indexOf("GET /api/v1/auth/csrf")).toBe(1);
  });

  it("bloqueio mostra a contagem regressiva e desativa o botão", async () => {
    fakeFetch({
      "GET /auth/me": () => json(401, err("unauthenticated")),
      "GET /auth/csrf": () => json(200, { csrfToken: "pre-1" }),
      "POST /auth/login": () => json(429, err("locked", { retryAfterSeconds: 125 })),
    });
    const el = await render("/admin");
    await submitLogin(el, "admin", "qualquer");

    expect(text(el)).toContain("bloqueado temporariamente");
    expect(text(el)).toContain("Tente novamente em 2 min 05 s");
    expect((el.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("troca obrigatória esconde o menu e mostra só a tela de senha", async () => {
    fakeFetch({ "GET /auth/me": () => json(200, me({ mustChangePassword: true })) });
    const el = await render("/admin/configuracoes");

    expect(el.querySelector('nav[aria-label="Menu do painel"]')).toBeNull();
    expect(document.title).toBe("Defina uma nova senha · Painel");
    expect(text(el)).toContain("12");
    expect(el.querySelectorAll('input[type="password"]').length).toBeGreaterThanOrEqual(2);
    expect(text(el)).not.toContain("Olá,");
    expect(el.querySelector('a[href="#/admin/senha"]')).toBeNull();
  });

  it("troca obrigatória: recusa do servidor mostra o campo e o código; depois de salvar, a sessão recarrega e libera o painel (revisão T114)", async () => {
    const sent: unknown[] = [];
    fakeFetch({
      "GET /auth/me": [() => json(200, me({ mustChangePassword: true })), () => json(200, me())],
      "POST /auth/password": [
        (init) => {
          sent.push(JSON.parse(String(init?.body)));
          return json(
            400,
            err("validation", { ref: "ref-senha", fields: { newPassword: "Senha muito comum." } }),
          );
        },
        (init) => {
          sent.push(JSON.parse(String(init?.body)));
          return new Response(null, { status: 204 });
        },
      ],
    });
    const el = await render("/admin");
    await until(() => el.querySelector("#currentPassword") !== null);
    type(el.querySelector("#currentPassword") as HTMLInputElement, "temporaria-123");
    type(el.querySelector("#newPassword") as HTMLInputElement, "senha-comum-123");
    type(el.querySelector("#confirm") as HTMLInputElement, "senha-comum-123");
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Nova senha: Senha muito comum."));
    expect(text(el)).toContain("ref-senha");
    expect(document.activeElement?.getAttribute("role")).toBe("alert");

    type(el.querySelector("#newPassword") as HTMLInputElement, "uma frase longa e minha");
    type(el.querySelector("#confirm") as HTMLInputElement, "uma frase longa e minha");
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await until(() => el.querySelector('nav[aria-label="Menu do painel"]') !== null);
    expect(sent).toEqual([
      { currentPassword: "temporaria-123", newPassword: "senha-comum-123" },
      { currentPassword: "temporaria-123", newPassword: "uma frase longa e minha" },
    ]);
  });

  it("quem não é administrador não vê Configurações nem abre a tela pelo endereço", async () => {
    fakeFetch({
      "GET /auth/me": () =>
        json(
          200,
          me({ isAdmin: false, user: { ...me().user, role: { id: 2, name: "Editor", isSystem: false } } }),
        ),
    });
    const el = await render("/admin/configuracoes");

    expect(menuLabels(el)).toEqual(["Início"]);
    expect(text(el)).toContain("Você não tem permissão para acessar esta tela.");
  });

  it("endereço desconhecido mostra página não encontrada", async () => {
    fakeFetch({ "GET /auth/me": () => json(200, me()) });
    const el = await render("/admin/nao-existe");
    expect(text(el)).toContain("Página não encontrada");
    expect(document.title).toBe("Página não encontrada · Painel");
  });

  it("sair do painel avisa as abas do site, que usam a mesma sessão (FR-037c)", async () => {
    const tab = new BroadcastChannel(SESSION_CHANNEL);
    onTestFinished(() => tab.close());
    const got: unknown[] = [];
    tab.addEventListener("message", (e) => got.push(e.data));
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "POST /auth/logout": () => new Response(null, { status: 204 }),
    });
    const el = await render("/admin");
    act(() => [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Sair"))?.click());
    await until(() => got.length > 0);
    expect(got).toEqual([{ type: "signed-out" }]);
  });

  it("sair chama o logout com o token CSRF e volta ao login", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "POST /auth/logout": () => new Response(null, { status: 204 }),
    });
    const el = await render("/admin");
    const sair = [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Sair"));
    act(() => sair?.click());
    await flush();

    expect(text(el)).toContain("Entrar no painel");
    expect(text(el)).not.toContain("Sua sessão terminou");
    const logout = fetch.mock.calls.find(([u]) => String(u).endsWith("/auth/logout"));
    expect(new Headers(logout?.[1]?.headers).get("x-csrf-token")).toBe("csrf-1");
  });

  it("sessão que expira no meio do uso volta ao login com aviso", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /settings": () => json(401, err("unauthenticated")),
    });
    const el = await render("/admin/configuracoes");
    await until(() => text(el).includes("Entrar no painel"));
    expect(text(el)).toContain("Entrar no painel");
    expect(text(el)).toContain("Sua sessão terminou. Entre novamente.");
  });
});

describe("sessão encerrada com várias requisições em andamento", () => {
  it("um 401 que chega depois de outro não apaga o aviso de sessão terminada", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /users": () => json(401, err("unauthenticated")),
      // chega depois: o painel já está no login
      "GET /users/role-options": (() =>
        new Promise<Response>((r) => setTimeout(() => r(json(401, err("unauthenticated"))), 80))) as never,
    });
    const el = await render("/admin/usuarios");
    await until(() => text(el).includes("Entrar no painel"));
    await new Promise((r) => setTimeout(r, 150));
    // deixa assentar o que o 401 atrasado disparou
    await until(() => false, 300);
    expect(text(el)).toContain("Sua sessão terminou. Entre novamente.");
  });
});

describe("configurações", () => {
  const settings = {
    site: { name: "Portal Nexhub" },
    security: {
      idleMinutes: 480,
      maxSessionHours: 168,
      maxAttempts: 5,
      lockWindowMinutes: 15,
      minPasswordLength: 12,
    },
    ipRanges: [{ cidr: "10.0.0.0/8", description: "Rede interna" }],
    versions: { site: 1, security: 1, ipRanges: 1 },
    currentIp: "10.1.2.3",
  };

  const byId = (el: HTMLElement, id: string) => el.querySelector(`[id="${id}"]`) as HTMLInputElement;
  const submit = async (el: HTMLElement) => {
    act(() => (el.querySelector("form") as HTMLFormElement).requestSubmit());
    await flush();
  };
  const openAccessTab = async (el: HTMLElement) => {
    const tab = [...el.querySelectorAll('[role="tab"]')].find((t) => t.textContent === "Acesso ao painel");
    act(() => {
      tab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    await flush();
  };

  it("envia só o que mudou, com a versão, e recusa valor fora da faixa sem chamar o servidor", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /settings": () => json(200, settings),
      "PATCH /settings/security": () =>
        json(200, { security: { ...settings.security, idleMinutes: 60 }, version: 2 }),
    });
    const el = await render("/admin/configuracoes");
    await until(() => !!byId(el, "idleMinutes"));

    type(byId(el, "maxAttempts"), "50");
    await submit(el);
    expect(text(el)).toContain("Informe um número inteiro de 3 a 10.");
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith("/settings/security"))).toBe(false);

    type(byId(el, "maxAttempts"), "5");
    type(byId(el, "idleMinutes"), "60");
    await submit(el);
    const patch = fetch.mock.calls.find(([u]) => String(u).endsWith("/settings/security"));
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ idleMinutes: 60, version: 1 });
    expect(document.body.textContent).toContain("Parâmetros de segurança salvos");
  });

  it("faixas: mostra o IP atual, valida o CIDR e exibe a recusa de auto-bloqueio", async () => {
    const { fetch } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /settings": () => json(200, settings),
      "PUT /settings/ip-ranges": () =>
        json(
          409,
          err("conflict", { reason: "self_lockout", message: "Seu endereço 10.1.2.3 ficaria fora." }),
        ),
    });
    const el = await render("/admin/configuracoes");
    await until(() => !!el.querySelector('[role="tab"]'));
    await openAccessTab(el);
    expect(text(el)).toContain("10.1.2.3");

    type(byId(el, "ranges.0.cidr"), "10.0.0.0/33");
    await submit(el);
    expect(text(el)).toContain("Faixa 1: use o formato");
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith("/settings/ip-ranges"))).toBe(false);

    type(byId(el, "ranges.0.cidr"), "192.168.0.0/16");
    await submit(el);
    expect(text(el)).toContain("Seu endereço 10.1.2.3 ficaria fora.");
    const put = fetch.mock.calls.find(([u]) => String(u).endsWith("/settings/ip-ranges"));
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      ranges: [{ cidr: "192.168.0.0/16", description: "Rede interna" }],
      version: 1,
    });
  });

  it("aba Site: valida o nome vazio e salva com a versão", async () => {
    let sent: unknown;
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /settings": () => json(200, settings),
      "PATCH /settings/site": (init) => {
        sent = JSON.parse(String(init?.body));
        return json(200, { site: { name: "Portal RH" }, version: 2 });
      },
    });
    const el = await render("/admin/configuracoes");
    await until(() => !!el.querySelector('[role="tab"]'));
    const tab = [...el.querySelectorAll('[role="tab"]')].find((t) => t.textContent === "Site");
    act(() => {
      tab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    await until(() => !!byId(el, "site-name"));
    expect(byId(el, "site-name").value).toBe("Portal Nexhub");

    type(byId(el, "site-name"), "   ");
    act(() => (byId(el, "site-name").form as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Informe o nome do site."));
    expect(sent).toBeUndefined();

    type(byId(el, "site-name"), "  Portal RH ");
    act(() => (byId(el, "site-name").form as HTMLFormElement).requestSubmit());
    await until(() => sent !== undefined);
    expect(sent).toEqual({ name: "Portal RH", version: 1 });
    await until(() => text(document.body).includes("Nome do site salvo"));
  });

  it("conflito de versão: a aba remonta com os valores atuais e avisa; o resumo leva ao campo (revisão T118 c, d, h)", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /settings": [
        () => json(200, settings),
        () =>
          json(200, {
            ...settings,
            site: { name: "Portal Novo" },
            versions: { ...settings.versions, site: 2 },
          }),
      ],
      "PATCH /settings/site": [
        () =>
          json(400, err("validation", { fields: { name: "Nome inválido no servidor." }, ref: "ref-site" })),
        () => json(409, err("conflict", { reason: "version_mismatch" })),
      ],
    });
    const el = await render("/admin/configuracoes");
    await until(() => !!el.querySelector('[role="tab"]'));
    const tab = [...el.querySelectorAll('[role="tab"]')].find((t) => t.textContent === "Site");
    act(() => {
      tab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    await until(() => !!byId(el, "site-name"));

    type(byId(el, "site-name"), "Meu nome");
    act(() => (byId(el, "site-name").form as HTMLFormElement).requestSubmit());
    await until(() => text(el).includes("Nome inválido no servidor."));
    expect(text(el)).toContain("Código de referência: ref-site");
    const link = el.querySelector<HTMLAnchorElement>('[role="alert"] a');
    act(() => link?.click());
    expect(document.activeElement?.id).toBe("site-name");

    act(() => (byId(el, "site-name").form as HTMLFormElement).requestSubmit());
    await until(() => byId(el, "site-name")?.value === "Portal Novo");
    expect(text(el)).toContain("Outra pessoa alterou estas configurações");
  });
});

describe("revisão T118: casca", () => {
  it("falha na carga inicial (rede) aparece na tela de login", async () => {
    fakeFetch({ "GET /auth/me": () => Promise.reject(new TypeError("Failed to fetch")) as never });
    const el = await render("/admin");
    await until(() => text(el).includes("Entrar no painel"));
    expect(text(el)).toContain("Não foi possível conectar ao servidor");
  });

  it("IP fora das faixas (403) na carga inicial aparece na tela de login com o código", async () => {
    fakeFetch({
      "GET /auth/me": () =>
        json(403, err("forbidden", { message: "Seu endereço não pode acessar o painel.", ref: "ref-ip" })),
    });
    const el = await render("/admin");
    await until(() => text(el).includes("Entrar no painel"));
    expect(text(el)).toContain("Seu endereço não pode acessar o painel.");
    expect(text(el)).toContain("ref-ip");
  });

  it("manutenção (503) mostra o aviso global, que some na próxima resposta de sucesso", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /users": () => json(503, err("maintenance", { message: "Em manutenção." })),
      // chega depois do 503: a resposta de sucesso tira o aviso
      "GET /users/role-options": (() =>
        new Promise<Response>((r) => setTimeout(() => r(json(200, { items: [] })), 80))) as never,
    });
    const el = await render("/admin/usuarios");
    await until(() => text(el).includes("O sistema está em manutenção"));
    await new Promise((r) => setTimeout(r, 120));
    await until(() => !text(el).includes("O sistema está em manutenção"));
    expect(text(el)).not.toContain("O sistema está em manutenção");
  });

  it("sair sem rede avisa, mantém a sessão e permite tentar de novo", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "POST /auth/logout": [
        () => Promise.reject(new TypeError("Failed to fetch")) as never,
        () => new Response(null, { status: 204 }),
      ],
    });
    const el = await render("/admin");
    const sair = () => [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Sair"));
    act(() => sair()?.click());
    await until(() => text(document.body).includes("Não foi possível sair"));
    expect(text(el)).toContain("Olá, Ana Admin");
    expect(sair()?.disabled).toBe(false);

    act(() => sair()?.click());
    await until(() => text(el).includes("Entrar no painel"));
  });
});

function Quebra(): never {
  throw new Error("chunk não carregou");
}

describe("revisão T118: error boundary", () => {
  it("falha de um trecho mostra a mensagem e o botão Recarregar", async () => {
    const reload = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    act(() =>
      root.render(
        <ErrorBoundary onReload={reload}>
          <Quebra />
        </ErrorBoundary>,
      ),
    );
    expect(host.textContent).toContain("Não foi possível abrir esta tela");
    const btn = [...host.querySelectorAll("button")].find((b) => b.textContent === "Recarregar");
    act(() => btn?.click());
    expect(reload).toHaveBeenCalledOnce();
    spy.mockRestore();
    act(() => root.unmount());
    host.remove();
  });
});

describe("cópias locais de rascunho (T089; FR-017a)", () => {
  afterEach(() => localStorage.clear());

  it("sair da conta apaga todas as chaves nexhub.draft.*", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "POST /auth/logout": () => new Response(null, { status: 204 }),
    });
    const el = await render("/admin");
    localStorage.setItem("nexhub.draft.1.page.3", "{}");
    localStorage.setItem("nexhub.site.name", "Portal");
    const sair = [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Sair"));
    act(() => sair?.click());
    await until(() => text(el).includes("Entrar no painel"));
    expect(localStorage.getItem("nexhub.draft.1.page.3")).toBeNull();
    expect(localStorage.getItem("nexhub.site.name")).toBe("Portal");
  });

  it("sair sem rede mantém a sessão e as cópias", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "POST /auth/logout": () => Promise.reject(new TypeError("Failed to fetch")) as never,
    });
    const el = await render("/admin");
    localStorage.setItem("nexhub.draft.1.page.3", "{}");
    const sair = [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Sair"));
    act(() => sair?.click());
    await until(() => text(document.body).includes("Não foi possível sair"));
    expect(localStorage.getItem("nexhub.draft.1.page.3")).toBe("{}");
  });

  it("entrar com outra conta apaga as cópias de outra pessoa e mantém as próprias", async () => {
    localStorage.setItem("nexhub.draft.2.page.3", "{}");
    localStorage.setItem("nexhub.draft.1.page.4", "{}");
    fakeFetch({ "GET /auth/me": () => json(200, me()) });
    await render("/admin");
    expect(localStorage.getItem("nexhub.draft.2.page.3")).toBeNull();
    expect(localStorage.getItem("nexhub.draft.1.page.4")).toBe("{}");
  });
});
