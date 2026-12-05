import { PageHeader } from "../../common.tsx";

/**
 * "Aguardando publicação" (T077: só o ponto de entrada da rota; a lista das páginas em revisão
 * que a pessoa pode publicar entra em T078, FR-020a).
 */
export default function ReviewQueuePage() {
  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Aguardando publicação" />
      <p className="text-ink-700">As páginas enviadas para revisão aparecerão aqui.</p>
    </section>
  );
}
