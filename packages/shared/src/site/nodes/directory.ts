import { z } from "zod";
import { safeText } from "../text.ts";
import { defineNode } from "./define.ts";

/**
 * Directory (v1): departamentos e sistemas com busca (contracts/blocks.md, "Directory"; FR-028). O
 * nó guarda só a configuração; os dados vêm de `GET /public/directory`. A existência e o tipo das
 * categorias são conferidos ao gravar, pelo validador que o módulo `directory` registra no `site`.
 */

export const DIRECTORY_MAX_CATEGORIES = 100;

export const directoryPropsSchema = z
  .object({
    title: safeText({ max: 80 }).optional(),
    kinds: z.union(
      [
        z.tuple([z.literal("department")]),
        z.tuple([z.literal("system")]),
        z.tuple([z.literal("department"), z.literal("system")]),
      ],
      "Escolha departamentos, sistemas ou os dois.",
    ),
    /** Vazio = todas as categorias. */
    categoryIds: z
      .array(z.number().int().positive("Escolha uma categoria."))
      .max(DIRECTORY_MAX_CATEGORIES, `Use no máximo ${DIRECTORY_MAX_CATEGORIES} categorias.`),
    searchPlaceholder: safeText({ max: 80 }).optional(),
  })
  .strict();
export type DirectoryProps = {
  title?: string;
  kinds: ["department"] | ["system"] | ["department", "system"];
  categoryIds: number[];
  searchPlaceholder?: string;
};

export const directoryNode = defineNode<DirectoryProps>({
  type: "Directory",
  label: "Diretório",
  version: 1,
  container: false,
  props: directoryPropsSchema as unknown as z.ZodType<DirectoryProps>,
  scopes: { page: true, header: false, footer: false },
  root: true,
  nested: true,
  // a busca, a quantidade de resultados e os itens são sempre texto visível
  textBearing: () => true,
  incomplete: () => [],
  defaultProps: () => ({ kinds: ["department", "system"], categoryIds: [] }),
  exampleProps: () => ({
    title: "Departamentos e sistemas",
    kinds: ["department", "system"],
    categoryIds: [],
    searchPlaceholder: "Nome, sigla ou ramal",
  }),
});
