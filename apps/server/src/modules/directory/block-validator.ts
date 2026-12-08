import type { DirectoryProps } from "@nexhub/shared/site/nodes/directory";
import type { SiteBlockValidator } from "../service-contracts.ts";
import type { DirectoryRepo } from "./repo.ts";

/**
 * Validador do bloco `Directory` (contracts/blocks.md, "Directory"), registrado no `site`: cada
 * categoria escolhida existe e é de um dos tipos que o bloco exibe. As props já passaram pelo
 * esquema do nó.
 */
export function directoryBlockValidator(repo: DirectoryRepo): SiteBlockValidator {
  return (node) => {
    const { kinds, categoryIds } = node.props as unknown as DirectoryProps;
    if (categoryIds.length === 0) return null;
    const kindOf = new Map(repo.categories().map((c) => [c.id, c.kind]));
    const chosen = categoryIds.map((id) => kindOf.get(id));
    const field = "props.categoryIds";
    if (chosen.includes(undefined))
      return [{ field, message: "Uma categoria escolhida não existe mais. Escolha de novo." }];
    if (chosen.some((kind) => !(kinds as readonly unknown[]).includes(kind)))
      return [{ field, message: "Uma categoria escolhida é de um tipo que o bloco não exibe." }];
    return null;
  };
}
