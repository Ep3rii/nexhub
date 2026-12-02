import { z } from "zod";
import { scopeSchema } from "../permissions.ts";

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(40)
  .regex(/^[a-z0-9._-]+$/, "Use apenas letras minúsculas, números, ponto, hífen e sublinhado");

export const loginRequestSchema = z.object({
  username: z.string().trim().min(1).max(40),
  password: z.string().min(1).max(256),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(1).max(256),
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

export const authUserSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  displayName: z.string(),
  role: z.object({ id: z.number().int(), name: z.string(), isSystem: z.boolean() }),
});
export type AuthUserDto = z.infer<typeof authUserSchema>;

export const meResponseSchema = z.object({
  user: authUserSchema,
  /** Perfil de sistema "Administrador": vê tudo, inclusive o que é só de administrador. */
  isAdmin: z.boolean(),
  permissions: z.array(
    z.object({
      resource: z.string(),
      action: z.string(),
      scope: scopeSchema,
      allAreas: z.boolean(),
      areaIds: z.array(z.number().int()),
    }),
  ),
  csrfToken: z.string(),
  mustChangePassword: z.boolean(),
  /** Política vigente, para o indicador da tela de troca de senha. */
  passwordPolicy: z.object({ minLength: z.number().int() }),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const loginResponseSchema = z.object({
  user: authUserSchema,
  csrfToken: z.string(),
  mustChangePassword: z.boolean(),
});
export type LoginResponse = z.infer<typeof loginResponseSchema>;
