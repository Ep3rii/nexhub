import type { ReactElement } from "react";
import { useSession } from "../../session.tsx";
import { PageHeader } from "../common.tsx";
import { ImportSection } from "./csv-import/ImportSection.tsx";
import { ExportSection } from "./ExportSection.tsx";

/** Planilhas do diretório (FR-027a): exportação e, para quem cria ou edita itens, importação. */
export default function CsvScreen(): ReactElement {
  const { can } = useSession();
  const canImport = can("directory.entries", "create") || can("directory.entries", "edit");
  return (
    <section className="flex max-w-4xl flex-col gap-8">
      <PageHeader title="Planilhas (CSV)" />
      <ExportSection />
      {canImport ? <ImportSection /> : null}
    </section>
  );
}
