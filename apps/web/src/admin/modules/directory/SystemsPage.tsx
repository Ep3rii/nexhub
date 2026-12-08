import { type SystemDto, systemDtoSchema, systemPageSchema } from "@nexhub/shared/schemas/directory";
import { type ItemsConfig, ItemsPage } from "./ItemsPage.tsx";

/** Sistemas do diretório (T134). */

const CONFIG: ItemsConfig<SystemDto> = {
  kind: "system",
  collection: "systems",
  path: "/admin/diretorio/sistemas",
  title: "Sistemas",
  one: "sistema",
  many: "sistemas",
  intro: "Sistemas do diretório do site, com o endereço de acesso. Um sistema inativo não aparece no site.",
  searchLabel: "Buscar sistema",
  itemSchema: systemDtoSchema,
  pageSchema: systemPageSchema,
  columns: [
    { key: "department", header: "Responsável", render: (s) => s.department?.acronym ?? "—" },
    { key: "internal", header: "Tipo", render: (s) => (s.internal ? "Interno" : "Externo") },
  ],
  deleteWarning: (s) =>
    s.department
      ? `O sistema está vinculado ao departamento ${s.department.name}, que continua cadastrado.`
      : "O sistema não está vinculado a nenhum departamento.",
};

export default function SystemsPage() {
  return <ItemsPage config={CONFIG} />;
}
