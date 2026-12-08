import type { DirectoryCsvKind } from "@nexhub/shared/schemas/directory-csv";

export const CSV_KIND_LABELS: Record<DirectoryCsvKind, string> = {
  departments: "Departamentos",
  systems: "Sistemas",
};

/** Coluna que identifica o item na planilha. */
export const CSV_KEY_LABELS: Record<DirectoryCsvKind, string> = { departments: "Sigla", systems: "Nome" };
