import { PageHeader } from "../../common.tsx";

/**
 * Biblioteca de imagens do site (T077: só o ponto de entrada da rota; lista, envio, texto
 * alternativo, "onde é usada" e exclusão entram em T092).
 */
export default function ImagesPage() {
  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Imagens" />
      <p className="text-ink-700">As imagens do site aparecerão aqui.</p>
    </section>
  );
}
