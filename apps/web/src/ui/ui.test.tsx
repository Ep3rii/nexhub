import { act, type ReactNode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Alert, Button, Dialog, FormErrors, PasswordField, Select, Table, TextField } from "./index.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function render(node: ReactNode): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const q = <T extends Element>(el: ParentNode, sel: string) => el.querySelector(sel) as T;

describe("campos", () => {
  it("TextField liga rótulo, dica e erro ao input", () => {
    const el = render(
      <TextField label="Usuário" id="username" hint="Letras minúsculas" error="Obrigatório" required />,
    );
    const input = q<HTMLInputElement>(el, "input");
    expect(q<HTMLLabelElement>(el, "label").htmlFor).toBe("username");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("username-hint username-error");
    expect(el.querySelector("#username-error")?.textContent).toBe("Obrigatório");
  });

  it("PasswordField alterna a visibilidade com botão rotulado", () => {
    const el = render(<PasswordField label="Senha" />);
    const input = q<HTMLInputElement>(el, "input");
    const toggle = q<HTMLButtonElement>(el, "button");
    expect(input.type).toBe("password");
    expect(toggle.getAttribute("aria-label")).toBe("Mostrar senha");
    act(() => toggle.click());
    expect(input.type).toBe("text");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe("Ocultar senha");
  });

  it("Select nativo com opção vazia", () => {
    const el = render(
      <Select
        label="Perfil"
        placeholder="Selecione…"
        options={[{ value: "1", label: "Editor" }]}
        defaultValue=""
      />,
    );
    const options = [...el.querySelectorAll("option")].map((o) => o.textContent);
    expect(options).toEqual(["Selecione…", "Editor"]);
  });
});

describe("Button", () => {
  it("em carregamento fica desabilitado e com aria-busy", () => {
    const onClick = vi.fn();
    const el = render(
      <Button loading onClick={onClick}>
        Salvar
      </Button>,
    );
    const b = q<HTMLButtonElement>(el, "button");
    expect(b.disabled).toBe(true);
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b.type).toBe("button");
  });
});

const rows = [
  { id: 1, name: "Ana" },
  { id: 2, name: "Bia" },
];

function Paged() {
  const [page, setPage] = useState(1);
  return (
    <Table
      caption="Usuários"
      columns={[{ key: "name", header: "Nome", render: (r) => r.name, rowHeader: true }]}
      rows={rows}
      rowKey={(r) => r.id}
      pagination={{ page, pageSize: 2, total: 5, onPageChange: setPage }}
    />
  );
}

describe("Table", () => {
  it("tem caption, cabeçalhos com scope e paginação", () => {
    const el = render(<Paged />);
    expect(q(el, "caption").textContent).toBe("Usuários");
    expect(q(el, "thead th").getAttribute("scope")).toBe("col");
    expect(q(el, "tbody th").getAttribute("scope")).toBe("row");
    const [prev, next] = [...el.querySelectorAll("nav button")] as HTMLButtonElement[];
    expect(el.textContent).toContain("Página 1 de 3");
    expect(prev?.disabled).toBe(true);
    act(() => next?.click());
    act(() => next?.click());
    expect(el.textContent).toContain("Página 3 de 3");
    expect(next?.disabled).toBe(true);
  });

  it("mostra mensagem quando vazia", () => {
    const el = render(<Table caption="X" columns={[]} rows={[]} rowKey={() => 0} />);
    expect(el.textContent).toContain("Nenhum registro encontrado.");
  });
});

describe("Alert e FormErrors", () => {
  it("erro é anunciado com role=alert e mostra o código de referência", () => {
    const el = render(<Alert variant="error" title="Falhou" reference="abc" />);
    expect(q(el, "[role=alert]").textContent).toContain("Código de referência: abc");
  });

  it("FormErrors recebe o foco e o link leva ao campo", () => {
    const el = render(
      <>
        <FormErrors errors={{ username: "Obrigatório" }} labels={{ username: "Usuário" }} />
        <input id="username" />
      </>,
    );
    expect(document.activeElement).toBe(q(el, "[role=alert]"));
    act(() => q<HTMLAnchorElement>(el, "a").click());
    expect(document.activeElement?.id).toBe("username");
  });

  it("FormErrors sem erros não renderiza nada", () => {
    const el = render(<FormErrors errors={{}} />);
    expect(el.innerHTML).toBe("");
  });
});

describe("Dialog", () => {
  it("abre com título ligado por aria-labelledby e fecha pelo botão", () => {
    const onClose = vi.fn();
    const el = render(
      <Dialog open onClose={onClose} title="Excluir usuário" description="Esta ação não pode ser desfeita.">
        corpo
      </Dialog>,
    );
    const dialog = q<HTMLDialogElement>(el, "dialog");
    expect(dialog.hasAttribute("open")).toBe(true);
    const labelledBy = dialog.getAttribute("aria-labelledby") ?? "";
    expect(document.getElementById(labelledBy)?.textContent).toBe("Excluir usuário");
    act(() => q<HTMLButtonElement>(el, "button[aria-label=Fechar]").click());
    expect(onClose).toHaveBeenCalledOnce();
  });
});
