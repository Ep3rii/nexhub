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

  it("Select (Radix) liga o rótulo ao combobox e mostra o placeholder", () => {
    const el = render(
      <Select
        label="Perfil"
        id="role"
        placeholder="Selecione…"
        error="Obrigatório"
        options={[{ value: "1", label: "Editor" }]}
      />,
    );
    const trigger = q<HTMLButtonElement>(el, "#role");
    expect(q<HTMLLabelElement>(el, "label").htmlFor).toBe("role");
    expect(trigger.getAttribute("role")).toBe("combobox");
    expect(trigger.getAttribute("aria-invalid")).toBe("true");
    expect(trigger.getAttribute("aria-describedby")).toBe("role-error");
    expect(trigger.textContent).toContain("Selecione…");
  });

  it("Select mostra o rótulo da opção escolhida", () => {
    const el = render(
      <Select
        label="Perfil"
        id="role"
        value="2"
        options={[
          { value: "1", label: "Editor" },
          { value: "2", label: "Autor" },
        ]}
      />,
    );
    expect(q(el, "#role").textContent).toContain("Autor");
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
    expect(prev?.getAttribute("aria-disabled")).toBe("true");
    act(() => prev?.click());
    expect(el.textContent).toContain("Página 1 de 3");
    act(() => next?.click());
    act(() => next?.click());
    expect(el.textContent).toContain("Página 3 de 3");
    expect(next?.getAttribute("aria-disabled")).toBe("true");
  });

  it("carregando, os botões de página ignoram o clique sem perder o foco", () => {
    const onPageChange = vi.fn();
    const pagination = { page: 2, pageSize: 2, total: 5, onPageChange };
    const el = render(
      <Table caption="X" columns={[]} rows={rows} rowKey={(r) => r.id} busy pagination={pagination} />,
    );
    for (const button of el.querySelectorAll<HTMLButtonElement>("nav button")) {
      button.focus();
      act(() => button.click());
      expect(document.activeElement).toBe(button);
    }
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it("mostra mensagem quando vazia", () => {
    const el = render(<Table caption="X" columns={[]} rows={[]} rowKey={() => 0} />);
    expect(el.textContent).toContain("Nenhum registro encontrado.");
  });

  it("sem linhas, carregando mostra Carregando… e falha não afirma que está vazia (revisão T118 f)", () => {
    const loading = render(<Table caption="X" columns={[]} rows={[]} rowKey={() => 0} busy />);
    expect(loading.textContent).toContain("Carregando…");
    expect(loading.textContent).not.toContain("Nenhum registro");
    const failed = render(<Table caption="Y" columns={[]} rows={[]} rowKey={() => 0} failed />);
    expect(failed.textContent).toContain("Não foi possível carregar a lista.");
    expect(failed.textContent).not.toContain("Nenhum registro");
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

  it("FormErrors usa fieldIds para o link e mostra o código de referência (revisão T118 d, h)", () => {
    const el = render(
      <>
        <FormErrors
          errors={{ name: "Obrigatório" }}
          labels={{ name: "Nome" }}
          fieldIds={{ name: "area-name" }}
          reference="ref-9"
        />
        <input id="area-name" />
      </>,
    );
    expect(q(el, "[role=alert]").textContent).toContain("Código de referência: ref-9");
    act(() => q<HTMLAnchorElement>(el, "a").click());
    expect(document.activeElement?.id).toBe("area-name");
  });

  it("FormErrors sem erros não renderiza nada", () => {
    const el = render(<FormErrors errors={{}} />);
    expect(el.innerHTML).toBe("");
  });
});

describe("Dialog", () => {
  it("abre em portal com título ligado por aria-labelledby e fecha pelo botão", () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Editar usuário" description="Altere os dados.">
        corpo
      </Dialog>,
    );
    const dialog = q<HTMLElement>(document.body, "[role=dialog]");
    const labelledBy = dialog.getAttribute("aria-labelledby") ?? "";
    expect(document.getElementById(labelledBy)?.textContent).toBe("Editar usuário");
    const describedBy = dialog.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)?.textContent).toBe("Altere os dados.");
    act(() => q<HTMLButtonElement>(dialog, "button[aria-label=Fechar]").click());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("confirmação destrutiva usa alertdialog", () => {
    render(
      <Dialog
        open
        onClose={() => {}}
        role="alertdialog"
        title="Excluir usuário?"
        footer={<Button>Excluir</Button>}
      />,
    );
    const dialog = q<HTMLElement>(document.body, "[role=alertdialog]");
    expect(dialog.textContent).toContain("Excluir usuário?");
  });

  it("fechado não renderiza nada", () => {
    render(<Dialog open={false} onClose={() => {}} title="X" />);
    expect(document.body.querySelector("[role=dialog]")).toBeNull();
  });
});
