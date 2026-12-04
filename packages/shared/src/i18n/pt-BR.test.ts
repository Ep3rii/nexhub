import { describe, expect, it } from "vitest";
import { z } from "zod";
import { userCreateSchema } from "../schemas/access.ts";
import { formatBytes, formatDate, formatDateTime } from "./pt-BR.ts";

// T111: nenhuma mensagem de validação em inglês chega à tela; datas e tamanhos em pt-BR.

const messages = (schema: z.ZodType, value: unknown) =>
  (schema.safeParse(value).error?.issues ?? []).map((i) => i.message);

describe("mensagens de validação em pt-BR", () => {
  it("erros comuns viram frases curtas e amigáveis", () => {
    const s = z.object({
      nome: z.string().min(3),
      curto: z.string().max(5),
      obrigatorio: z.string(),
      idade: z.number().min(18).max(99),
      email: z.email(),
      tipo: z.enum(["a", "b"]),
      lista: z.array(z.string()).min(1),
    });
    expect(
      messages(s, { nome: "ab", curto: "abcdefg", idade: "x", email: "nao", tipo: "c", lista: [] }),
    ).toEqual([
      "Use no mínimo 3 caracteres.",
      "Use no máximo 5 caracteres.",
      "Preencha este campo.",
      "Informe um número.",
      "E-mail inválido.",
      "Escolha uma das opções.",
      "Escolha ao menos um item.",
    ]);
    expect(messages(z.number().min(18), 10)).toEqual(["Informe um número a partir de 18."]);
    expect(messages(z.number().max(1000), 5000)).toEqual(["Informe um número até 1.000."]);
  });

  it("textos próprios dos esquemas continuam valendo", () => {
    expect(messages(userCreateSchema, { username: "ab", displayName: "", roleId: 1, password: "" })).toEqual(
      expect.arrayContaining(["Informe o nome.", "Informe a senha inicial."]),
    );
  });

  it("nenhuma mensagem em inglês nos esquemas do projeto", () => {
    const all = [
      ...messages(userCreateSchema, {}),
      ...messages(userCreateSchema, { username: 1, displayName: 2, roleId: "x", password: 3, extra: true }),
    ];
    for (const m of all) expect(m, m).not.toMatch(/\b(expected|received|Invalid|Too|must)\b/);
  });
});

describe("formatos pt-BR", () => {
  it("datas", () => {
    expect(formatDateTime(null)).toBe("Nunca");
    expect(formatDateTime("inválida")).toBe("Nunca");
    expect(formatDateTime("2026-12-02T15:04:00")).toMatch(/^02\/12\/2026,? 15:04$/);
    expect(formatDate("2026-12-02T15:04:00")).toBe("02/12/2026");
  });

  it("tamanhos", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(100)).toBe("1 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3,0 MB");
    expect(formatBytes(1.25 * 1024 ** 3)).toBe("1,25 GB");
  });
});
