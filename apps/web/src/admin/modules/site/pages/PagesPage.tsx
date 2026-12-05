import { PageHeader } from "../../common.tsx";

/**
 * Lista de páginas do site (T077: só o ponto de entrada da rota; a lista com busca, situação,
 * revisão e filtros, e "Nova página", entram em T078).
 */
export default function PagesPage() {
  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Páginas" />
      <p className="text-ink-700">As páginas do site aparecerão aqui.</p>
    </section>
  );
}
