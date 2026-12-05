import type { MeResponse } from "@nexhub/shared";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buttonByText, err, fakeFetch, json, me, render, text, type, until } from "../../../test-utils.tsx";

/** Biblioteca de imagens no painel (T092; FR-015, FR-016, FR-044, research R11). */

// o jsdom não decodifica imagens nem tem canvas: a decodificação e a redução são simuladas
const codec = vi.hoisted(() => ({
  decode: vi.fn(async (_f: Blob) => ({ width: 800, height: 600 })),
  resize: vi.fn(
    async (_f: Blob, _w: number, _h: number, t: string) => new Blob([new Uint8Array(500)], { type: t }),
  ),
}));
vi.mock("./prepare.ts", async (original) => ({
  ...(await original<typeof import("./prepare.ts")>()),
  browserCodec: codec,
}));

const MiB = 1024 * 1024;
const SRC = `/media/site/${"a".repeat(64)}.png`;

function grant(resource: string, actions: string[]): MeResponse["permissions"] {
  return actions.map((action) => ({ resource, action, scope: "all", allAreas: true, areaIds: [] }));
}

function person(actions: string[]) {
  return me({
    isAdmin: false,
    user: { ...me().user, displayName: "Edu Editor", role: { id: 9, name: "Editor", isSystem: false } },
    permissions: grant("site.pages", actions),
  });
}

const item = {
  id: 4,
  src: SRC,
  mime: "image/png",
  bytes: Math.round(2.36 * MiB),
  width: 1920,
  height: 1080,
  altDefault: "Fachada da sede",
  uploadedAt: "2026-12-04T12:00:00.000Z",
  uploadedBy: { id: 2, displayName: "Bia Autora" },
  usageCount: 2,
};
const unused = { ...item, id: 5, altDefault: null, usageCount: 0, bytes: 1000 };

function list(items = [item, unused], maxBytes = 5 * MiB) {
  return { items, page: 1, pageSize: 25, total: items.length, maxBytes };
}

const noHidden = { pages: 0, personalSections: 0 };
const detail4 = {
  ...item,
  usage: [
    { kind: "page", id: 10, title: "Início", where: "live" },
    { kind: "header", where: "draft" },
  ],
  hidden: { pages: 1, personalSections: 0 },
  version: 3,
};
const detail5 = { ...unused, usage: [], hidden: noHidden, version: 1 };

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const fileInput = (el: HTMLElement) => el.querySelector<HTMLInputElement>('input[type="file"]');

function choose(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  act(() => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function pngFile(bytes: number) {
  return new File([new Uint8Array(bytes)], "foto.png", { type: "image/png" });
}

beforeEach(() => {
  codec.decode.mockReset().mockResolvedValue({ width: 800, height: 600 });
  codec.resize.mockClear();
});

describe("biblioteca de imagens", () => {
  it("lista as imagens com tamanho em MB, dimensões e uso no formato pt-BR", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "edit", "delete"])),
      "GET /site/images": () => json(200, list()),
    });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Fachada da sede"));

    const rows = [...el.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
    expect(rows[0]).toContain("1.920 × 1.080 px · 2,3 MB");
    expect(rows[0]).toContain("por Bia Autora");
    expect(rows[0]).toContain("2 usos");
    expect(rows[1]).toContain("Imagem nº 5");
    expect(rows[1]).toContain("(sem texto alternativo)");
    expect(rows[1]).toContain("Não usada");
    expect(text(el)).toContain("Tamanho máximo: 5,0 MB.");
    expect(fileInput(el)?.accept).toBe("image/png,image/jpeg,image/webp");
  });

  it("só com ver: sem enviar, sem excluir e sem editar o texto alternativo", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, person(["view"])),
      "GET /site/images": () => json(200, list()),
      "GET /site/images/4": () => json(200, detail4),
    });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Fachada da sede"));

    expect(fileInput(el)).toBeNull();
    expect(el.querySelector('button[aria-label^="Excluir"]')).toBeNull();
    act(() =>
      el.querySelector<HTMLButtonElement>('button[aria-label="Detalhes de Fachada da sede"]')?.click(),
    );
    await until(() => text(dialog() ?? el).includes("Onde é usada"));
    expect(dialog()?.querySelector("input#imagem-alt")).toBeNull();
    expect(text(dialog() as HTMLElement)).toContain("Texto alternativo padrão: Fachada da sede");
  });

  it("acima do limite efetivo: recusa antes de enviar, com a mensagem em MB", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "edit"])),
      "GET /site/images": () => json(200, list([item], 1 * MiB)),
    });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Fachada da sede"));

    choose(fileInput(el) as HTMLInputElement, pngFile(Math.round(2.08 * MiB)));
    await until(() => text(el).includes("A imagem tem"));

    expect(el.querySelector('[role="alert"]')?.textContent).toContain(
      "A imagem tem 2,0 MB; o limite é 1,0 MB.",
    );
    expect(codec.decode).toHaveBeenCalledOnce();
    expect(codec.resize).not.toHaveBeenCalled();
    expect(calls).not.toContain("POST /site/images");
  });

  it("decode() que falha: não envia", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "edit"])),
      "GET /site/images": () => json(200, list()),
    });
    codec.decode.mockRejectedValueOnce(new Error("EncodingError"));
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Fachada da sede"));

    choose(fileInput(el) as HTMLInputElement, pngFile(1000));
    await until(() => text(el).includes("Não foi possível ler a imagem"));
    expect(calls).not.toContain("POST /site/images");
  });

  it("acima de 2.560 px: reduz no navegador, envia o arquivo reduzido e abre os detalhes", async () => {
    let sent: unknown = null;
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "edit"])),
      "GET /site/images": () => json(200, list()),
      "POST /site/images": (init) => {
        sent = init?.body;
        return json(201, {
          id: 5,
          sha256: "a".repeat(64),
          src: SRC,
          mime: "image/webp",
          bytes: 500,
          width: 2560,
          height: 1280,
          altDefault: null,
          duplicate: false,
        });
      },
      "GET /site/images/5": () => json(200, detail5),
    });
    codec.decode.mockResolvedValueOnce({ width: 6000, height: 3000 });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Fachada da sede"));

    // 8 MB acima do limite de 5 MB, mas a redução acontece antes da conferência do tamanho
    choose(fileInput(el) as HTMLInputElement, pngFile(8 * MiB));
    await until(() => calls.includes("GET /site/images/5"));

    expect(codec.resize).toHaveBeenCalledWith(expect.any(Blob), 2560, 1280, "image/webp", 0.85);
    expect(sent).toBeInstanceOf(Blob);
    expect((sent as Blob).size).toBe(500);
    await until(() => text(dialog() ?? el).includes("Onde é usada"));
    expect(text(dialog() as HTMLElement)).toContain("Esta imagem não é usada em nenhum lugar.");
    expect(text(document.body)).toContain("Reduzida para 2.560 × 1.280 px antes do envio.");
  });

  it("erro do servidor no envio aparece com a mensagem e a referência", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "edit"])),
      "GET /site/images": () => json(200, list()),
      "POST /site/images": () => json(400, err("validation", { reason: "image_animated" })),
    });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Fachada da sede"));

    choose(fileInput(el) as HTMLInputElement, pngFile(1000));
    await until(() => text(el).includes("Mensagem do servidor."));
    expect(text(el)).toContain("ref-1");
  });

  it("detalhes: onde é usada (com os usos ocultos só contados) e texto alternativo padrão", async () => {
    let patched: unknown = null;
    fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "edit"])),
      "GET /site/images": () => json(200, list()),
      "GET /site/images/4": [
        () => json(200, detail4),
        () => json(200, { ...detail4, altDefault: "Sede", version: 4 }),
      ],
      "PATCH /site/images/4": (init) => {
        patched = JSON.parse(String(init?.body));
        return json(200, { version: 4 });
      },
    });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Fachada da sede"));

    act(() =>
      el.querySelector<HTMLButtonElement>('button[aria-label="Detalhes de Fachada da sede"]')?.click(),
    );
    await until(() => text(dialog() ?? el).includes("Onde é usada"));
    const d = dialog() as HTMLElement;
    const usage = [...d.querySelectorAll("li")].map((li) => li.textContent);
    expect(usage).toEqual([
      'Página "Início" (versão publicada)',
      "Cabeçalho (rascunho)",
      "1 página que você não pode ver.",
    ]);

    const input = d.querySelector<HTMLInputElement>("input#imagem-alt") as HTMLInputElement;
    expect(input.value).toBe("Fachada da sede");
    type(input, "  Sede  ");
    act(() => buttonByText("Salvar texto alternativo", d)?.click());
    await until(() => patched !== null);
    expect(patched).toEqual({ altDefault: "Sede", version: 3 });
  });

  it("excluir: imagem em uso não pode ser excluída e mostra onde é usada", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "delete"])),
      "GET /site/images": () => json(200, list()),
      "GET /site/images/4": () => json(200, detail4),
    });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Fachada da sede"));

    act(() => el.querySelector<HTMLButtonElement>('button[aria-label="Excluir Fachada da sede"]')?.click());
    await until(() => text(dialog() ?? el).includes("Onde é usada"));
    const d = dialog() as HTMLElement;
    expect(text(d)).toContain("está em uso nos lugares abaixo e não pode ser excluída");
    expect(buttonByText("Excluir", d)?.disabled).toBe(true);
    expect(calls.some((c) => c.startsWith("DELETE"))).toBe(false);
  });

  it("excluir: sem uso, exclui com a versão; 409 image_in_use mostra os usos atuais", async () => {
    const { fetch, calls } = fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "delete"])),
      "GET /site/images": () => json(200, list()),
      "GET /site/images/5": [
        () => json(200, detail5),
        () =>
          json(200, {
            ...detail5,
            usage: [{ kind: "section", id: 3, title: "Rodapé azul", where: "saved" }],
          }),
      ],
      "DELETE /site/images/5": () => json(409, err("conflict", { reason: "image_in_use" })),
    });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Imagem nº 5"));

    act(() => el.querySelector<HTMLButtonElement>('button[aria-label="Excluir Imagem nº 5"]')?.click());
    await until(() => text(dialog() ?? el).includes("Esta imagem não é usada em nenhum lugar."));
    const d = dialog() as HTMLElement;
    expect(buttonByText("Excluir", d)?.disabled).toBe(false);
    act(() => buttonByText("Excluir", d)?.click());
    await until(() => text(dialog() ?? el).includes("Rodapé azul"));

    expect(calls.filter((c) => c === "DELETE /site/images/5")).toHaveLength(1);
    const url = fetch.mock.calls.find(([, init]) => init?.method === "DELETE")?.[0];
    expect(new URL(String(url), "http://localhost").search).toBe("?version=1");
    expect(text(dialog() as HTMLElement)).toContain('Seção salva "Rodapé azul" (salva)');
    expect(buttonByText("Excluir", dialog() as HTMLElement)?.disabled).toBe(true);
  });

  it("excluir sem uso: 204 fecha o diálogo e recarrega a lista", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, person(["view", "delete"])),
      "GET /site/images": [() => json(200, list()), () => json(200, list([item]))],
      "GET /site/images/5": () => json(200, detail5),
      "DELETE /site/images/5": () => new Response(null, { status: 204 }),
    });
    const el = await render("/admin/site/imagens");
    await until(() => text(el).includes("Imagem nº 5"));

    act(() => el.querySelector<HTMLButtonElement>('button[aria-label="Excluir Imagem nº 5"]')?.click());
    await until(() => text(dialog() ?? el).includes("Esta imagem não é usada em nenhum lugar."));
    act(() => buttonByText("Excluir", dialog() as HTMLElement)?.click());
    await until(() => !text(el).includes("Imagem nº 5"));

    expect(calls).toContain("DELETE /site/images/5");
    expect(calls.filter((c) => c === "GET /site/images")).toHaveLength(2);
    expect(text(document.body)).toContain('Imagem "Imagem nº 5" excluída');
  });
});
