import {
  type DirectoryVisibility,
  directoryVisibilitySchema,
} from "@nexhub/shared/schemas/directory-visibility";
import type { ReactElement } from "react";
import { Alert } from "../../../ui/index.ts";
import { NativeSelect, type Option } from "./controls.tsx";
import { VISIBILITY_LABELS, type VisibilityRow } from "./visibility-choices.ts";

const OPTIONS: Option[] = directoryVisibilitySchema.options.map((value) => ({
  value,
  label: VISIBILITY_LABELS[value],
}));

const MANAGER_ROW = "department-manager";

// sem ver a categoria, o servidor não pode separar os itens por ela (public-item-selection.ts)
const categoryHint = (items: string): string =>
  `Se não for "Todos", os blocos Diretório limitados a algumas categorias mostram todos os ${items} a quem não pode ver a categoria.`;

const HINTS: Record<string, string> = {
  "department-category": categoryHint("departamentos"),
  "system-category": categoryHint("sistemas"),
  [MANAGER_ROW]: "Dado pessoal: quem responde pelo departamento.",
};

interface VisibilityFieldRowProps {
  row: VisibilityRow;
  /** Escolha ainda não salva. */
  choice: DirectoryVisibility | undefined;
  disabled: boolean;
  onChoose: (visibility: DirectoryVisibility) => void;
}

/** Um campo do diretório e quem o vê no site (T135). */
export function VisibilityFieldRow({
  row,
  choice,
  disabled,
  onChoose,
}: VisibilityFieldRowProps): ReactElement {
  return (
    <div className="flex flex-col gap-1">
      <NativeSelect
        id={row.id}
        label={row.label}
        hint={HINTS[row.id]}
        value={choice ?? row.visibility}
        options={OPTIONS}
        disabled={disabled}
        onChange={(value) => onChoose(directoryVisibilitySchema.parse(value))}
      />
      {choice ? (
        <p className="text-sm font-medium text-amber-950">
          Não salvo. Gravado agora: {VISIBILITY_LABELS[row.visibility]}.
        </p>
      ) : null}
      {row.id === MANAGER_ROW && choice === "public" ? (
        <Alert variant="warning">
          O responsável é um dado pessoal. Ao salvar, ele fica visível para qualquer pessoa que abrir o site,
          sem login.
        </Alert>
      ) : null}
    </div>
  );
}
