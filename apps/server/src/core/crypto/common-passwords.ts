import { COMMON_PASSWORDS } from "./common-passwords.data.ts";

let set: Set<string> | null = null;

/** Verdadeiro se a senha (sem diferenciar maiúsculas) está entre as 10 mil mais comuns. */
export function isCommonPassword(password: string): boolean {
  set ??= new Set(COMMON_PASSWORDS.split("\n"));
  return set.has(password.trim().toLowerCase());
}
