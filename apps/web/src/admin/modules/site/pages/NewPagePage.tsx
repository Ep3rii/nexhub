import { checkSlug, SLUG_MAX_LENGTH, slugify, slugMessage } from "@nexhub/shared/site/slug";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { navigate } from "../../../../router/index.ts";
import { Button, FormErrors, Select, TextField, useToast } from "../../../../ui/index.ts";
import { ApiError } from "../../../api/client.ts";
import { useMe } from "../../../session.tsx";
import { linkClass, PageHeader, ProblemAlert, useLoad, useSubmit } from "../../common.tsx";
import { type SlugAvailable, useSiteApi } from "../api.ts";

/**
 * "Nova página" (T078; contracts/api.md `POST /site/pages`): título, endereço sugerido a partir do
 * título por `slugify` (até a pessoa editar o endereço) e conferido por `GET /site/slug-available`
 * enquanto digita, e área por `GET /site/area-options`. Quem só pode criar em algumas áreas precisa
 * escolher uma delas; os demais podem deixar "Sem área". A página nasce em branco e abre em seguida.
 */

const NO_AREA = "sem-area";
const CHECK_DELAY_MS = 350;
const TITLE_MAX = 120;

type SlugState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ok" }
  | { kind: "bad"; message: string }
  | { kind: "unknown" };

export function slugReasonMessage(reason: SlugAvailable["reason"]): string {
  if (reason === "slug_taken") return "Este endereço já é usado por outra página.";
  if (reason === "slug_reserved") return slugMessage("slug_reserved");
  return slugMessage("format");
}

export default function NewPagePage() {
  const me = useMe();
  const site = useSiteApi();
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [area, setArea] = useState<string | undefined>(undefined);
  const [slugState, setSlugState] = useState<SlugState>({ kind: "idle" });
  const { fields, reference, setFields, problem, busy, run } = useSubmit();

  // perfil restrito a áreas (sem `allAreas` na permissão de criar) precisa escolher uma área
  const areaRequired =
    !me.isAdmin &&
    !me.permissions.some((p) => p.resource === "site.pages" && p.action === "create" && p.allAreas);
  const areas = useLoad(useCallback(() => site.areaOptions(), [site]));
  const areaOptions = [
    ...(areaRequired ? [] : [{ value: NO_AREA, label: "Sem área" }]),
    ...(areas.data?.items ?? []).map((a) => ({ value: String(a.id), label: a.name })),
  ];
  const areaValue = area ?? (areaRequired ? undefined : NO_AREA);

  // conferência do endereço enquanto digita: formato e palavras reservadas aqui, unicidade no servidor
  useEffect(() => {
    if (!slug) {
      setSlugState({ kind: "idle" });
      return;
    }
    const local = checkSlug(slug);
    if (local !== "ok") {
      setSlugState({ kind: "bad", message: slugMessage(local) });
      return;
    }
    setSlugState({ kind: "checking" });
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      site
        .slugAvailable(slug, undefined, { signal: ctrl.signal })
        .then((r) =>
          setSlugState(r.available ? { kind: "ok" } : { kind: "bad", message: slugReasonMessage(r.reason) }),
        )
        .catch((err: unknown) => {
          if ((err as Error)?.name === "AbortError") return;
          // sem a conferência, o servidor ainda recusa um endereço repetido ao criar
          setSlugState({ kind: "unknown" });
        });
    }, CHECK_DELAY_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [slug, site]);

  function changeTitle(value: string) {
    setTitle(value);
    if (!slugEdited) setSlug(slugify(value));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errors: Record<string, string> = {};
    const cleanTitle = title.trim();
    if (!cleanTitle) errors.title = "Informe o título.";
    const local = checkSlug(slug);
    if (!slug) errors.slug = "Informe o endereço.";
    else if (local !== "ok") errors.slug = slugMessage(local);
    else if (slugState.kind === "bad") errors.slug = slugState.message;
    if (areaRequired && !area) errors.areaId = "Escolha a área da página.";
    if (Object.keys(errors).length > 0) {
      setFields(errors);
      return;
    }
    const created = await run(async () => {
      try {
        return await site.pages.create({
          title: cleanTitle,
          slug,
          ...(areaValue && areaValue !== NO_AREA ? { areaId: Number(areaValue) } : {}),
        });
      } catch (err) {
        // outra pessoa ficou com o endereço depois da conferência: erro no próprio campo
        if (err instanceof ApiError && err.reason === "slug_taken") return "taken" as const;
        throw err;
      }
    });
    if (created === "taken") {
      const message = slugReasonMessage("slug_taken");
      setSlugState({ kind: "bad", message });
      setFields({ slug: message });
      return;
    }
    if (!created) return;
    toast({ title: `Página "${cleanTitle}" criada`, variant: "success" });
    navigate(`/admin/site/paginas/${created.id}`);
  }

  const slugHint =
    slugState.kind === "checking"
      ? "Conferindo se o endereço está livre…"
      : slugState.kind === "ok"
        ? "Endereço disponível."
        : slugState.kind === "unknown"
          ? "Não foi possível conferir agora; o endereço será conferido ao criar."
          : "Sugerido a partir do título. Depois da primeira publicação, o endereço não muda.";
  const slugError = fields?.slug ?? (slugState.kind === "bad" ? slugState.message : undefined);

  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <PageHeader title="Nova página" />
      <p>
        <a className={linkClass()} href="#/admin/site/paginas">
          Voltar para Páginas
        </a>
      </p>
      <FormErrors
        errors={fields}
        labels={{ title: "Título", slug: "Endereço", areaId: "Área" }}
        fieldIds={{ title: "nova-pagina-titulo", slug: "nova-pagina-endereco", areaId: "nova-pagina-area" }}
        reference={reference}
      />
      <ProblemAlert problem={problem ?? areas.problem} />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <TextField
          id="nova-pagina-titulo"
          label="Título"
          required
          maxLength={TITLE_MAX}
          value={title}
          error={fields?.title}
          onChange={(e) => changeTitle(e.target.value)}
        />
        <TextField
          id="nova-pagina-endereco"
          label="Endereço"
          required
          maxLength={SLUG_MAX_LENGTH}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={slug}
          hint={slugHint}
          error={slugError}
          onChange={(e) => {
            setSlugEdited(true);
            setSlug(e.target.value.trim().toLowerCase());
          }}
        />
        <p className="-mt-2 text-sm text-ink-700">
          No site: <code className="font-mono">#/p/{slug || "…"}</code>
        </p>
        <Select
          id="nova-pagina-area"
          label="Área"
          required={areaRequired}
          value={areaValue}
          placeholder="Escolha a área…"
          onValueChange={setArea}
          options={areaOptions}
          error={fields?.areaId}
          hint="Define quem pode editar e publicar a página, conforme as áreas de cada perfil."
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>
            Criar página
          </Button>
          <Button variant="secondary" onClick={() => navigate("/admin/site/paginas")}>
            Cancelar
          </Button>
        </div>
      </form>
    </section>
  );
}
