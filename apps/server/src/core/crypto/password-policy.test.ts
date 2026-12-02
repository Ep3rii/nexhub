import { describe, expect, it } from "vitest";
import { AppError } from "../http/errors.ts";
import { isCommonPassword } from "./common-passwords.ts";
import { passwordProblem, validatePassword } from "./password-policy.ts";

describe("política de senha", () => {
  it("conhece as senhas comuns sem diferenciar maiúsculas", () => {
    expect(isCommonPassword("password")).toBe(true);
    expect(isCommonPassword("PassWord")).toBe(true);
    expect(isCommonPassword("qwertyuiop")).toBe(true);
    expect(isCommonPassword("x9#Lm2!vQ7@tR4")).toBe(false);
  });

  it("aplica tamanho mínimo e lista comum", () => {
    expect(passwordProblem("curta", 12)).toMatch(/no mínimo 12/);
    expect(passwordProblem("1234567890123", 12)).toBeNull();
    expect(passwordProblem("Unbelievable", 12)).toMatch(/muito comum/);
    expect(passwordProblem("pássaro azul no telhado", 12)).toBeNull();
  });

  it("lança validation/password_policy com o campo", () => {
    try {
      validatePassword("abc", { minPasswordLength: 12 }, "newPassword");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      const err = e as AppError;
      expect(err.code).toBe("validation");
      expect(err.reason).toBe("password_policy");
      expect(err.fields).toHaveProperty("newPassword");
    }
  });
});
