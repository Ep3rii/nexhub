import { formatNumber } from "@nexhub/shared/i18n/format";
import { MEDIA_SRC } from "@nexhub/shared/site/style/style";
import { ImagePlus, Images, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../../../../ui/Button.tsx";
import { Dialog } from "../../../../../ui/Dialog.tsx";
import { ApiError } from "../../../../api/client.ts";
import type { ImageItem } from "../../api.ts";
import { ACCEPT_ATTRIBUTE, browserCodec, prepareImageUpload } from "../../images/prepare.ts";
import { useFieldServices } from "./services.tsx";
import type { FieldBaseProps, FieldResult } from "./types.ts";

/**
 * Campo de imagem (T086; FR-015, FR-016): escolher da biblioteca (`GET /site/images`) ou enviar
 * um arquivo novo (`POST /site/images`). O envio passa pelo preparo da biblioteca (T092,
 * `images/prepare.ts`): redução só acima de 2.560 px e recusa antes do envio acima do limite
 * efetivo (`maxBytes`), com "A imagem tem X MB; o limite é Y MB". Ao escolher, o texto
 * alternativo padrão da imagem acompanha a escolha (`onPick`), para o bloco preencher o seu.
 */

/** Informações da imagem escolhida, para quem usa o campo (ex.: texto alternativo padrão). */
export type PickedImage = { id: number; altDefault: string | null };

export function ImageInput({
  label,
  value,
  onChange,
  hint,
  disabled,
  optional = false,
  onPick,
}: FieldBaseProps<number | null> & {
  optional?: boolean;
  /** Substitui `onChange` quando a escolha vem da biblioteca ou do envio. */
  onPick?: ((image: PickedImage) => FieldResult) | undefined;
}) {
  const services = useFieldServices();
  const fileId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ id: number; src: string; alt: string } | null>(null);

  // miniatura da imagem atual (o documento guarda só o id)
  useEffect(() => {
    if (value === null) return;
    if (preview?.id === value) return;
    const ctrl = new AbortController();
    services
      .getImage(value, ctrl.signal)
      .then((img) => setPreview({ id: img.id, src: img.src, alt: img.altDefault ?? "" }))
      .catch(() => {
        if (!ctrl.signal.aborted) setPreview(null);
      });
    return () => ctrl.abort();
  }, [value, preview?.id, services]);

  const choose = (image: PickedImage & { src?: string }) => {
    const r = onPick ? onPick(image) : onChange(image.id);
    setError(r.ok ? null : r.message);
    if (r.ok && image.src) setPreview({ id: image.id, src: image.src, alt: image.altDefault ?? "" });
    return r;
  };

  const upload = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const { maxBytes } = await services.listImages();
      // mesmo preparo da biblioteca (T092): `img.decode()`, redução só acima de 2.560 px e
      // recusa antes do envio acima do limite efetivo
      const prepared = await prepareImageUpload(file, maxBytes, browserCodec);
      if (!prepared.ok) {
        setError(prepared.message);
        return;
      }
      const up = await services.uploadImage(prepared.blob);
      choose({ id: up.id, altDefault: up.altDefault, src: up.src });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Não foi possível enviar a imagem.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const shown = value !== null && preview?.id === value && MEDIA_SRC.test(preview.src) ? preview : null;

  return (
    <fieldset className="flex flex-col gap-2 rounded-md border border-ink-300 p-3">
      <legend className="px-1 text-sm font-medium text-ink-900">{label}</legend>
      {hint && <p className="text-sm text-ink-700">{hint}</p>}
      {value === null ? (
        <p className="text-sm text-ink-700">Nenhuma imagem escolhida.</p>
      ) : shown ? (
        <img
          src={shown.src}
          alt={`Imagem escolhida: ${shown.alt || `nº ${value}`}`}
          className="max-h-32 w-fit rounded border border-ink-300"
        />
      ) : (
        <p className="text-sm text-ink-700">Imagem nº {formatNumber(value)}</p>
      )}
      {services.pagesDenied && (
        <p className="text-sm text-ink-700">
          Seu perfil não pode ver as imagens do site, por isso não dá para escolher imagens aqui.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {services.pagesDenied ? null : (
          <>
            <Button variant="secondary" disabled={disabled || busy} onClick={() => setOpen(true)}>
              <Images aria-hidden="true" className="size-4" />
              Escolher da biblioteca
            </Button>
            <label
              htmlFor={fileId}
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-ink-400 bg-white px-4 py-2 text-sm font-medium text-ink-900 hover:bg-ink-100 focus-within:outline-2"
            >
              <ImagePlus aria-hidden="true" className="size-4" />
              {busy ? "Enviando…" : "Enviar imagem"}
              <input
                ref={fileRef}
                id={fileId}
                type="file"
                accept={ACCEPT_ATTRIBUTE}
                className="sr-only"
                disabled={disabled || busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
            </label>
          </>
        )}
        {optional && value !== null && (
          <Button
            variant="ghost"
            disabled={disabled || busy}
            onClick={() => {
              const r = onChange(null);
              setError(r.ok ? null : r.message);
            }}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            Remover imagem
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-red-800">
          {error}
        </p>
      )}
      {open && (
        <ImageLibraryDialog
          selected={value}
          onClose={() => setOpen(false)}
          onChoose={(img) => {
            const r = choose({ id: img.id, altDefault: img.altDefault, src: img.src });
            if (r.ok) setOpen(false);
          }}
        />
      )}
    </fieldset>
  );
}

function ImageLibraryDialog({
  selected,
  onClose,
  onChoose,
}: {
  selected: number | null;
  onClose: () => void;
  onChoose: (image: ImageItem) => void;
}) {
  const services = useFieldServices();
  const [items, setItems] = useState<ImageItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    services
      .listImages(ctrl.signal)
      .then((list) => setItems(list.items))
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [services]);

  return (
    <Dialog open onClose={onClose} title="Escolher imagem" className="w-[min(48rem,calc(100vw-2rem))]">
      {failed ? (
        <p role="alert" className="text-red-800">
          Não foi possível carregar as imagens.
        </p>
      ) : items === null ? (
        <p role="status">Carregando…</p>
      ) : items.length === 0 ? (
        <p>Nenhuma imagem na biblioteca. Envie uma imagem pelo botão "Enviar imagem".</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {items.map((img) => {
            const name = img.altDefault?.trim() || `Imagem nº ${formatNumber(img.id)}`;
            return (
              <li key={img.id}>
                <button
                  type="button"
                  aria-pressed={img.id === selected}
                  onClick={() => onChoose(img)}
                  className="flex w-full flex-col items-start gap-1 rounded-md border border-ink-300 p-2 text-left text-sm hover:bg-ink-100 aria-pressed:border-brand-700 aria-pressed:bg-brand-50"
                >
                  {MEDIA_SRC.test(img.src) && (
                    <img
                      src={img.src}
                      alt=""
                      width={img.width}
                      height={img.height}
                      loading="lazy"
                      className="h-24 w-full rounded object-cover"
                    />
                  )}
                  <span className="line-clamp-2 text-ink-900">{name}</span>
                  <span className="text-ink-700">
                    {formatNumber(img.width)} × {formatNumber(img.height)} px
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
