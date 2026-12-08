import type { DirectoryKind } from "@nexhub/shared";
import type { DirectoryField } from "@nexhub/shared/site/directory-public";

/** Os mesmos nomes dos formulários do painel; "Tipo" sozinho não diria nada fora do formulário. */
export const DIRECTORY_FIELD_LABELS: { [Kind in DirectoryKind]: Record<DirectoryField<Kind>, string> } = {
  department: {
    acronym: "Sigla",
    parent: "Departamento superior",
    category: "Categoria",
    phone: "Telefone",
    extension: "Ramal",
    email: "E-mail",
    location: "Local",
    hours: "Horário de atendimento",
    manager: "Responsável",
  },
  system: {
    url: "Endereço",
    category: "Categoria",
    description: "Descrição",
    department: "Departamento responsável",
    internal: "Tipo (interno ou externo)",
  },
};
