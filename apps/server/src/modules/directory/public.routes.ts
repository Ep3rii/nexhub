import { directoryKindSchema } from "@nexhub/shared";
import { DIRECTORY_MAX_CATEGORIES } from "@nexhub/shared/site/nodes/directory";
import { z } from "zod";
import type { Router } from "../../core/modules/types.ts";
import { publicDirectory } from "./public-directory.ts";
import type { DirectoryRepo } from "./repo.ts";
import { viewerOf } from "./visibility.ts";

/**
 * `GET /public/directory` (T129; contracts/api.md, "Site público"): os dados do bloco Diretório,
 * projetados para quem vê. Sessão opcional (canais `panel` e `site`), fora das faixas de IP. A
 * resposta depende da sessão: `Vary: Cookie`, inclusive nos erros; o `no-store` vem do núcleo.
 */

/** Lista separada por vírgulas; ausente ou vazia = sem filtro. */
const list = <T extends z.ZodType<unknown, string>>(item: T, max: number) =>
  z
    .string()
    .optional()
    .transform((v): string[] => (v ? v.split(",") : []))
    .pipe(z.array(z.string()).max(max, `Envie no máximo ${max} valores.`))
    .pipe(z.array(item));

const querySchema = z.object({
  kinds: list(directoryKindSchema as z.ZodType<z.infer<typeof directoryKindSchema>, string>, 2),
  categories: list(
    z
      .string()
      .regex(/^[1-9][0-9]{0,14}$/, "Categoria inválida.")
      .transform(Number),
    DIRECTORY_MAX_CATEGORIES,
  ),
});

export function publicDirectoryRoutes(r: Router, repo: DirectoryRepo): void {
  r.get("/public/directory", { access: { public: true }, ipRestricted: false }, (c) => {
    c.header("Vary", "Cookie");
    return c.json(publicDirectory(repo, viewerOf(c.get("session")), querySchema.parse(c.req.query())));
  });
}
