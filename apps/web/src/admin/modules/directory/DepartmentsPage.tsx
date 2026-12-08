import {
  type DepartmentDto,
  departmentDtoSchema,
  departmentPageSchema,
} from "@nexhub/shared/schemas/directory";
import { type ItemsConfig, ItemsPage } from "./ItemsPage.tsx";

/** Departamentos do diretório (T134). */

function deleteWarning(d: DepartmentDto): string {
  const links: string[] = [];
  if (d.childCount > 0)
    links.push(
      d.childCount === 1
        ? "1 departamento ficará sem departamento superior"
        : `${d.childCount} departamentos ficarão sem departamento superior`,
    );
  if (d.systemCount > 0)
    links.push(
      d.systemCount === 1
        ? "1 sistema ficará sem departamento responsável"
        : `${d.systemCount} sistemas ficarão sem departamento responsável`,
    );
  return links.length > 0
    ? `Atenção: ${links.join(" e ")}.`
    : "Nenhum outro departamento ou sistema depende dele.";
}

const CONFIG: ItemsConfig<DepartmentDto> = {
  kind: "department",
  collection: "departments",
  path: "/admin/diretorio/departamentos",
  title: "Departamentos",
  one: "departamento",
  many: "departamentos",
  intro:
    "Departamentos do diretório do site, com sigla, telefone, ramal e outros contatos. Um departamento inativo não aparece no site.",
  searchLabel: "Buscar departamento",
  itemSchema: departmentDtoSchema,
  pageSchema: departmentPageSchema,
  columns: [
    { key: "acronym", header: "Sigla", render: (d) => d.acronym },
    { key: "extension", header: "Ramal", render: (d) => d.extension ?? "—" },
  ],
  deleteWarning,
};

export default function DepartmentsPage() {
  return <ItemsPage config={CONFIG} />;
}
