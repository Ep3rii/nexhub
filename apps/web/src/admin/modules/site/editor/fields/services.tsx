import type { DirectoryCategoryDto } from "@nexhub/shared/schemas/directory";
import { createContext, type ReactNode, use } from "react";
import type { ImageDetail, ImageList, ImageUploaded, PageOption, SiteApi } from "../../api.ts";

/**
 * Serviços de rede usados pelos campos (T086): seletor de página (`GET /site/page-options`) e
 * imagens (`GET /site/images`, envio e detalhe). Ficam num contexto para o editor montá-los sobre
 * o cliente do site (`useSiteApi`, T077) e os testes trocarem por versões simuladas.
 */
export interface FieldServices {
  pageOptions: (q: string, signal?: AbortSignal) => Promise<PageOption[]>;
  listImages: (signal?: AbortSignal) => Promise<ImageList>;
  getImage: (id: number, signal?: AbortSignal) => Promise<ImageDetail>;
  uploadImage: (file: Blob) => Promise<ImageUploaded>;
  /** Perfil sem `site.pages: view`: os campos explicam em vez de oferecer páginas e imagens. */
  pagesDenied?: boolean;
  /** Categorias do diretório; ausente para perfis sem `directory.entries: view`. */
  directoryCategories?: (signal?: AbortSignal) => Promise<DirectoryCategoryOption[]>;
}

export type DirectoryCategoryOption = Pick<DirectoryCategoryDto, "id" | "kind" | "name">;

export function fieldServicesFrom(site: SiteApi): FieldServices {
  return {
    pageOptions: async (q, signal) =>
      (await site.pageOptions(q.trim() === "" ? undefined : q.trim(), signal ? { signal } : undefined)).items,
    listImages: (signal) => site.images.list({ pageSize: 100 }, signal ? { signal } : undefined),
    getImage: (id, signal) => site.images.get(id, signal ? { signal } : undefined),
    uploadImage: (file) => site.images.upload(file),
  };
}

const FieldServicesContext = createContext<FieldServices | null>(null);

export function FieldServicesProvider({
  services,
  children,
}: {
  services: FieldServices;
  children: ReactNode;
}) {
  return <FieldServicesContext value={services}>{children}</FieldServicesContext>;
}

export function useFieldServices(): FieldServices {
  const services = use(FieldServicesContext);
  if (!services) throw new Error("Campo do editor fora do FieldServicesProvider.");
  return services;
}
