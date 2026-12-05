import { formatBytes, formatDateTime, formatNumber } from "@nexhub/shared/i18n/format";
import { MEDIA_SRC } from "@nexhub/shared/site/style/style";
import { ImagePlus, Search } from "lucide-react";
import { type FormEvent, useCallback, useId, useRef, useState } from "react";
import {
  Button,
  type Column,
  ConfirmDialog,
  Dialog,
  Table,
  TextField,
  useToast,
} from "../../../../ui/index.ts";
import { ApiError, describeError } from "../../../api/client.ts";
import { useSession } from "../../../session.tsx";
import { Loading, PageHeader, type Problem, ProblemAlert, useLoad, useSubmit } from "../../common.tsx";
import { type ImageDetail, type ImageItem, type ImageUsage, useSiteApi } from "../api.ts";
import { ACCEPT_ATTRIBUTE, browserCodec, MAX_EDGE, prepareImageUpload } from "./prepare.ts";

/**
 * Biblioteca de imagens do site (T092; FR-015, FR-016, FR-044, research R11 e R12): lista com
 * busca e paginação, envio (redução no navegador só acima de 2.560 px, `img.decode()` e recusa
 * antes do envio acima do limite efetivo `maxBytes`), texto alternativo padrão, "onde é usada" e
 * exclusão. Permissões (contracts/api.md): ver pede `site.pages: view`; enviar e editar o texto
 * alternativo, `edit`; excluir, `delete`. O servidor valida e saneia tudo de novo.
 */

const PAGE_SIZE = 25;

/** Nome legível da imagem: o texto alternativo padrão ou o número. */
export function imageName(image: Pick<ImageItem, "id" | "altDefault">): string {
  return image.altDefault?.trim() || `Imagem nº ${formatNumber(image.id)}`;
}

function usageCountLabel(n: number): string {
  if (n === 0) return "Não usada";
  return n === 1 ? "1 uso" : `${formatNumber(n)} usos`;
}

type Pending = { kind: "details"; id: number } | { kind: "delete"; image: ImageItem } | null;

export default function ImagesPage() {
  const { can } = useSession();
  const site = useSiteApi();
  const toast = useToast();
  const fileId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<Pending>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProblem, setUploadProblem] = useState<Problem | null>(null);

  const list = useLoad(
    useCallback(() => site.images.list({ ...(q ? { q } : {}), page, pageSize: PAGE_SIZE }), [site, q, page]),
  );
  const canEdit = can("site.pages", "edit");
  const canDelete = can("site.pages", "delete");

  function search(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setQ(typed.trim());
  }

  async function upload(file: File) {
    setUploadProblem(null);
    setUploading(true);
    try {
      // o limite efetivo vem do servidor (`maxBytes`), nunca de um valor fixo no código
      const maxBytes = list.data?.maxBytes ?? (await site.images.list({ pageSize: 1 })).maxBytes;
      const prepared = await prepareImageUpload(file, maxBytes, browserCodec);
      if (!prepared.ok) {
        setUploadProblem({ message: prepared.message, reference: undefined });
        return;
      }
      const up = await site.images.upload(prepared.blob);
      toast({
        title: up.duplicate ? "Esta imagem já estava na biblioteca" : "Imagem enviada",
        ...(prepared.resized
          ? {
              description: `Reduzida para ${formatNumber(prepared.width)} × ${formatNumber(prepared.height)} px antes do envio.`,
            }
          : {}),
        variant: "success",
      });
      await list.reload();
      // abre os detalhes para preencher o texto alternativo padrão
      setPending({ kind: "details", id: up.id });
    } catch (err) {
      setUploadProblem(describeError(err));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const columns: Column<ImageItem>[] = [
    {
      key: "preview",
      header: "Imagem",
      render: (img) =>
        MEDIA_SRC.test(img.src) ? (
          <img
            src={img.src}
            alt=""
            width={img.width}
            height={img.height}
            loading="lazy"
            className="h-16 w-24 rounded border border-ink-300 object-cover"
          />
        ) : null,
    },
    {
      key: "name",
      header: "Texto alternativo padrão",
      rowHeader: true,
      render: (img) =>
        img.altDefault?.trim() ? (
          img.altDefault
        ) : (
          <span className="text-ink-700">
            {imageName(img)} <span className="italic">(sem texto alternativo)</span>
          </span>
        ),
    },
    {
      key: "size",
      header: "Dimensões e tamanho",
      render: (img) => (
        <span className="whitespace-nowrap">
          {formatNumber(img.width)} × {formatNumber(img.height)} px · {formatBytes(img.bytes)}
        </span>
      ),
    },
    {
      key: "uploaded",
      header: "Enviada em",
      render: (img) => (
        <>
          {formatDateTime(img.uploadedAt)}
          {img.uploadedBy ? (
            <span className="block text-ink-700">por {img.uploadedBy.displayName}</span>
          ) : null}
        </>
      ),
    },
    { key: "usage", header: "Uso", render: (img) => usageCountLabel(img.usageCount) },
    {
      key: "actions",
      header: "Ações",
      render: (img) => (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => setPending({ kind: "details", id: img.id })}
            aria-label={`Detalhes de ${imageName(img)}`}
          >
            Detalhes
          </Button>
          {canDelete ? (
            <Button
              variant="ghost"
              onClick={() => setPending({ kind: "delete", image: img })}
              aria-label={`Excluir ${imageName(img)}`}
            >
              Excluir
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const maxBytes = list.data?.maxBytes;

  return (
    <section className="flex flex-col gap-4">
      <PageHeader title="Imagens">
        {canEdit ? (
          <label
            htmlFor={fileId}
            aria-disabled={uploading || undefined}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 focus-within:outline-2 focus-within:outline-offset-2 aria-disabled:cursor-wait aria-disabled:opacity-70"
          >
            <ImagePlus aria-hidden="true" className="size-4" />
            {uploading ? "Enviando…" : "Enviar imagem"}
            <input
              ref={fileRef}
              id={fileId}
              type="file"
              accept={ACCEPT_ATTRIBUTE}
              className="sr-only"
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
              }}
            />
          </label>
        ) : null}
      </PageHeader>
      <p className="max-w-3xl text-ink-700">
        Imagens PNG, JPEG ou WebP usadas nas páginas, no cabeçalho e no rodapé do site.
        {maxBytes ? ` Tamanho máximo: ${formatBytes(maxBytes)}.` : ""} Imagens com mais de{" "}
        {formatNumber(MAX_EDGE)} px de lado são reduzidas antes do envio. Uma imagem em uso não pode ser
        excluída.
      </p>

      <ProblemAlert problem={uploadProblem} />

      <search>
        <form onSubmit={search} className="flex flex-wrap items-end gap-3">
          <TextField
            id="busca-imagens"
            label="Buscar pelo texto alternativo"
            value={typed}
            maxLength={300}
            onChange={(e) => setTyped(e.target.value)}
            className="w-72"
          />
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" className="size-4" />
            Buscar
          </Button>
        </form>
      </search>

      <ProblemAlert problem={list.problem} />
      <Table
        caption="Imagens do site"
        columns={columns}
        rows={list.data?.items ?? []}
        rowKey={(img) => img.id}
        busy={list.busy}
        failed={Boolean(list.problem)}
        emptyMessage={q ? "Nenhuma imagem encontrada com essa busca." : "Nenhuma imagem enviada ainda."}
        pagination={
          list.data
            ? {
                page: list.data.page,
                pageSize: list.data.pageSize,
                total: list.data.total,
                onPageChange: setPage,
              }
            : undefined
        }
      />

      {pending?.kind === "details" ? (
        <ImageDetailsDialog
          imageId={pending.id}
          canEdit={canEdit}
          onClose={() => setPending(null)}
          onChanged={() => void list.reload()}
        />
      ) : null}
      {pending?.kind === "delete" ? (
        <DeleteImageDialog
          image={pending.image}
          onClose={() => setPending(null)}
          onDeleted={() => {
            setPending(null);
            void list.reload();
          }}
        />
      ) : null}
    </section>
  );
}

// ------------------------------------------------------------------ "onde é usada"

const USAGE_KIND: Record<ImageUsage["kind"], string> = {
  page: "Página",
  nav: "Menu",
  header: "Cabeçalho",
  footer: "Rodapé",
  section: "Seção salva",
  template: "Modelo de página",
};

const USAGE_WHERE: Record<ImageUsage["where"], string> = {
  draft: "rascunho",
  live: "versão publicada",
  history: "histórico de versões",
  saved: "salva",
};

function plural(n: number, one: string, many: string): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

/** Linhas de usos ocultos: só contagens, sem títulos (data-model, "Permissões"). */
function hiddenLines(hidden: ImageDetail["hidden"]): string[] {
  const lines: string[] = [];
  if (hidden.pages > 0) {
    lines.push(`${plural(hidden.pages, "página", "páginas")} que você não pode ver.`);
  }
  const ps = hidden.personalSections;
  if (typeof ps === "number" && ps > 0) {
    lines.push(`${plural(ps, "seção pessoal", "seções pessoais")} de outras pessoas.`);
  } else if (Array.isArray(ps)) {
    for (const s of ps) {
      if (s.count > 0) lines.push(`${plural(s.count, "seção pessoal", "seções pessoais")} de ${s.owner}.`);
    }
  }
  return lines;
}

/** Em uso, contando os usos que quem vê não pode abrir. */
export function isInUse(detail: Pick<ImageDetail, "usage" | "hidden">): boolean {
  return detail.usage.length > 0 || hiddenLines(detail.hidden).length > 0;
}

function UsageList({ detail, headingId }: { detail: ImageDetail; headingId: string }) {
  const hidden = hiddenLines(detail.hidden);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3 id={headingId} className="font-semibold">
        Onde é usada
      </h3>
      {detail.usage.length === 0 && hidden.length === 0 ? (
        <p className="text-ink-700">Esta imagem não é usada em nenhum lugar.</p>
      ) : (
        <ul className="list-disc pl-5">
          {detail.usage.map((u) => (
            <li key={`${u.kind}-${u.id ?? ""}-${u.where}`}>
              {USAGE_KIND[u.kind]}
              {u.title ? ` "${u.title}"` : ""} ({USAGE_WHERE[u.where]})
            </li>
          ))}
          {hidden.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ detalhes e texto alternativo

function ImageDetailsDialog({
  imageId,
  canEdit,
  onClose,
  onChanged,
}: {
  imageId: number;
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const site = useSiteApi();
  const toast = useToast();
  const usageId = useId();
  const detail = useLoad(useCallback(() => site.images.get(imageId), [site, imageId]));
  const [alt, setAlt] = useState<string | null>(null);
  const { fields, problem, busy, run } = useSubmit({
    onConflict: () => {
      setAlt(null);
      void detail.reload();
    },
  });
  const data = detail.data;
  const altValue = alt ?? data?.altDefault ?? "";

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    const trimmed = altValue.trim();
    await run(async () => {
      await site.images.setAlt(data.id, trimmed === "" ? null : trimmed, data.version);
      toast({ title: "Texto alternativo salvo", variant: "success" });
      setAlt(null);
      await detail.reload();
      onChanged();
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={data ? imageName(data) : "Detalhes da imagem"}
      className="w-[min(44rem,calc(100vw-2rem))]"
    >
      <ProblemAlert problem={detail.problem} />
      {data === null ? (
        detail.problem ? null : (
          <Loading />
        )
      ) : (
        <>
          {MEDIA_SRC.test(data.src) ? (
            <img
              src={data.src}
              alt={data.altDefault ?? ""}
              width={data.width}
              height={data.height}
              className="h-auto max-h-64 w-auto max-w-full self-start rounded border border-ink-300 object-contain"
            />
          ) : null}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="font-medium">Dimensões</dt>
            <dd>
              {formatNumber(data.width)} × {formatNumber(data.height)} px
            </dd>
            <dt className="font-medium">Tamanho</dt>
            <dd>{formatBytes(data.bytes)}</dd>
            <dt className="font-medium">Enviada em</dt>
            <dd>
              {formatDateTime(data.uploadedAt)}
              {data.uploadedBy ? ` por ${data.uploadedBy.displayName}` : ""}
            </dd>
          </dl>

          {canEdit ? (
            <form onSubmit={save} noValidate className="flex flex-col gap-3">
              <TextField
                id="imagem-alt"
                label="Texto alternativo padrão"
                hint="Descreva a imagem para quem usa leitor de tela. É sugerido ao colocar a imagem numa página, onde pode ser trocado."
                maxLength={300}
                value={altValue}
                error={fields?.altDefault}
                onChange={(e) => setAlt(e.target.value)}
              />
              <ProblemAlert problem={problem} />
              <div>
                <Button type="submit" loading={busy}>
                  Salvar texto alternativo
                </Button>
              </div>
            </form>
          ) : (
            <p>
              <span className="font-medium">Texto alternativo padrão: </span>
              {data.altDefault?.trim() || "não informado"}
            </p>
          )}

          <UsageList detail={data} headingId={usageId} />
        </>
      )}
    </Dialog>
  );
}

// ------------------------------------------------------------------ excluir

function DeleteImageDialog({
  image,
  onClose,
  onDeleted,
}: {
  image: ImageItem;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const site = useSiteApi();
  const toast = useToast();
  const usageId = useId();
  // os detalhes trazem a `version` e "onde é usada" (contracts/api.md)
  const detail = useLoad(useCallback(() => site.images.get(image.id), [site, image.id]));
  const [refused, setRefused] = useState(false);
  const { problem, busy, run } = useSubmit({ onConflict: () => void detail.reload() });
  const data = detail.data;
  const blocked = refused || (data !== null && isInUse(data));

  async function confirm() {
    if (!data || blocked) return;
    await run(async () => {
      try {
        await site.images.remove(data.id, data.version);
      } catch (err) {
        // passou a ser usada depois de abrir o diálogo: mostra os usos atuais
        if (err instanceof ApiError && err.reason === "image_in_use") {
          setRefused(true);
          await detail.reload();
          return;
        }
        throw err;
      }
      toast({ title: `Imagem "${imageName(image)}" excluída`, variant: "success" });
      onDeleted();
    });
  }

  return (
    <ConfirmDialog
      title="Excluir imagem?"
      description={
        blocked
          ? `"${imageName(image)}" está em uso nos lugares abaixo e não pode ser excluída.`
          : `"${imageName(image)}" será excluída da biblioteca. Esta ação não pode ser desfeita.`
      }
      confirmLabel="Excluir"
      busy={busy}
      confirmDisabled={data === null || blocked}
      onConfirm={confirm}
      onClose={onClose}
    >
      <ProblemAlert problem={problem ?? detail.problem} />
      {data === null ? detail.problem ? null : <Loading /> : <UsageList detail={data} headingId={usageId} />}
    </ConfirmDialog>
  );
}
