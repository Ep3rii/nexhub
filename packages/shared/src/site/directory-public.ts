import type { DirectoryKind } from "../schemas/directory.ts";
import type { DIRECTORY_VISIBILITY_FIELDS } from "../schemas/directory-visibility.ts";

/**
 * Resposta de `GET /public/directory` (contracts/api.md, "Site público"; FR-030). Só tipos, sem
 * Zod em tempo de execução: pode ser importado pelo casco público.
 *
 * Só itens ativos e só os campos visíveis para quem pede; campo oculto, sem permissão ou vazio
 * **não vem** (nunca `null` nem `""`). Os itens já vêm na ordem de exibição.
 */

export type { DirectoryKind };
export type DirectoryField<K extends DirectoryKind> = (typeof DIRECTORY_VISIBILITY_FIELDS)[K][number];

/** Departamento superior ou responsável; a sigla segue a visibilidade de `department.acronym`. */
export interface PublicDepartmentRef {
  id: number;
  name: string;
  acronym?: string;
}

export interface PublicDirectoryCategory {
  id: number;
  kind: DirectoryKind;
  name: string;
  position: number;
}

export interface PublicDepartment {
  id: number;
  name: string;
  acronym?: string;
  parent?: PublicDepartmentRef;
  /** Id em `categories`; ausente = sem categoria ou categoria não visível. */
  categoryId?: number;
  phone?: string;
  extension?: string;
  email?: string;
  location?: string;
  hours?: string;
  manager?: string;
}

export interface PublicSystem {
  id: number;
  name: string;
  url?: string;
  /** Id em `categories`; ausente = sem categoria ou categoria não visível. */
  categoryId?: number;
  description?: string;
  department?: PublicDepartmentRef;
  /** `true` = interno, `false` = externo. */
  internal?: boolean;
}

export interface PublicDirectory {
  /** Só os campos que quem pede pode ver: anônimo nunca recebe uma chave `login`. */
  visibility: {
    [K in DirectoryKind]: Partial<Record<DirectoryField<K>, "public" | "login">>;
  };
  /** Categorias dos itens enviados, por tipo, `position` e nome. */
  categories: PublicDirectoryCategory[];
  departments: PublicDepartment[];
  systems: PublicSystem[];
}
