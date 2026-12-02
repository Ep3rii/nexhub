import { AppError } from "../http/errors.ts";
import { isCommonPassword } from "./common-passwords.ts";

export const MAX_PASSWORD_LENGTH = 256;

/** Retorna a mensagem do problema, ou `null` se a senha atende à política (FR-016). */
export function passwordProblem(password: string, minLength: number): string | null {
  const length = [...password].length;
  if (length < minLength) return `A senha deve ter no mínimo ${minLength} caracteres.`;
  if (length > MAX_PASSWORD_LENGTH) return `A senha deve ter no máximo ${MAX_PASSWORD_LENGTH} caracteres.`;
  if (isCommonPassword(password)) return "Essa senha é muito comum. Escolha outra.";
  return null;
}

/** Lança `400 validation/password_policy` quando a senha não atende à política. */
export function validatePassword(
  password: string,
  params: { minPasswordLength: number },
  field = "password",
): void {
  const problem = passwordProblem(password, params.minPasswordLength);
  if (problem) {
    throw new AppError("validation", {
      reason: "password_policy",
      message: problem,
      fields: { [field]: problem },
    });
  }
}
