/**
 * Lista e busca do bloco `Directory`, baixadas sob demanda por `Directory.tsx` (T132; FR-028,
 * FR-030). Os itens vêm uma vez de `GET /public/directory`, só com os campos que quem vê pode ver,
 * e a busca roda aqui a cada tecla, sem nova requisição. Os links de e-mail, telefone e sistema são
 * montados por `SiteLink`/`hrefFor`; um valor que não passa na conferência vira só texto.
 */
import { directoryNoResults, directoryResults, siteMessages } from "@nexhub/shared/i18n/site-messages";
import type {
  PublicDepartment,
  PublicDepartmentRef,
  PublicDirectory,
  PublicSystem,
} from "@nexhub/shared/site/directory-public";
import { searchDirectory } from "@nexhub/shared/site/directory-search";
import { memo, type ReactNode, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { fetchPublicJson, PublicApiError } from "../../public/api.ts";
import { session } from "../../public/session.ts";
import { SiteLink } from "../render/Link.tsx";
import { LoadFailure } from "./LoadFailure.tsx";

type Data = Pick<PublicDirectory, "departments" | "systems"> & { categories: Map<number, string> };
type View = { kind: "loading" } | { kind: "ready"; data: Data } | { kind: "failed"; offline: boolean };

// ---------------------------------------------------------------- leitura da resposta

type Obj = Record<string, unknown>;
type Named = Obj & { id: number; name: string };
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const filled = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isNamed = (v: unknown): v is Named => isObject(v) && typeof v.id === "number" && filled(v.name);

/** Objetos com `id` e `name`; o resto da lista é ignorado. */
function named(raw: unknown): Named[] {
  if (!Array.isArray(raw)) throw new PublicApiError({ status: 200, code: "bad_response" });
  return raw.filter(isNamed);
}

/** Só os campos pedidos que são texto preenchido. */
function texts<K extends string>(item: Obj, keys: readonly K[]): { [P in K]?: string } {
  const out: { [P in K]?: string } = {};
  for (const key of keys) {
    const value = item[key];
    if (filled(value)) out[key] = value;
  }
  return out;
}

const refOf = (raw: unknown): PublicDepartmentRef | undefined =>
  isNamed(raw) ? { id: raw.id, name: raw.name, ...texts(raw, ["acronym"]) } : undefined;

const categoryOf = (item: Obj) =>
  typeof item.categoryId === "number" ? { categoryId: item.categoryId } : {};

function readDirectory(body: Obj): Data {
  return {
    categories: new Map(named(body.categories).map((c) => [c.id, c.name])),
    departments: named(body.departments).map((d): PublicDepartment => {
      const parent = refOf(d.parent);
      return {
        id: d.id,
        name: d.name,
        ...texts(d, ["acronym", "phone", "extension", "email", "location", "hours", "manager"]),
        ...categoryOf(d),
        ...(parent ? { parent } : {}),
      };
    }),
    systems: named(body.systems).map((s): PublicSystem => {
      const department = refOf(s.department);
      return {
        id: s.id,
        name: s.name,
        ...texts(s, ["url", "description"]),
        ...categoryOf(s),
        ...(department ? { department } : {}),
        ...(typeof s.internal === "boolean" ? { internal: s.internal } : {}),
      };
    }),
  };
}

/** A resposta traz campos "só com login" (um visitante sem login nunca recebe essa marca). */
const hasLoginFields = (body: Obj) =>
  isObject(body.visibility) &&
  Object.values(body.visibility).some(
    (fields) => isObject(fields) && Object.values(fields).includes("login"),
  );

/**
 * Busca os itens e confere quem o servidor viu com a sessão do site (FR-037c):
 * - campos do login sem sessão nesta aba (o "Sair" não chegou ao servidor, ou a sessão ainda não
 *   foi lida): são descartados, e a lista é pedida como visitante. Nada os tiraria da tela depois;
 * - sessão nesta aba e nenhum campo do login: ela pode ter terminado, então é relida, para os
 *   outros blocos da página também perderem esses campos.
 *
 * No painel a sessão do site não é lida, e vale só o `anonymous`.
 */
async function loadDirectory(path: string, anonymous: boolean, panel: boolean, signal: AbortSignal) {
  const body = await fetchPublicJson(path, { signal, anonymous });
  if (!panel && !signal.aborted) {
    const inside = session.getState().status === "authenticated";
    const login = hasLoginFields(body);
    if (login && !inside) return readDirectory(await fetchPublicJson(path, { signal, anonymous: true }));
    if (inside && !login) void session.refresh();
  }
  return readDirectory(body);
}

// ---------------------------------------------------------------- itens

const linkClass = "underline underline-offset-2 hover:no-underline";

const withAcronym = (d: { name: string; acronym?: string }) =>
  d.acronym === undefined ? d.name : `${d.name} (${d.acronym})`;

/** Linha "Nome: valor"; sem valor, não aparece. */
function Line({ label, children }: { label: string; children: ReactNode }) {
  if (children === undefined) return null;
  return (
    <div className="min-h-6">
      <dt className="inline font-medium">{label}:</dt> <dd className="inline">{children}</dd>
    </div>
  );
}

function DepartmentItem({ item: d }: { item: PublicDepartment }) {
  return (
    <>
      <p className="font-semibold">{withAcronym(d)}</p>
      <dl>
        <Line label={siteMessages.directoryExtension}>{d.extension}</Line>
        <Line label={siteMessages.directoryPhone}>
          {d.phone && (
            <SiteLink link={{ kind: "tel", number: d.phone }} className={linkClass}>
              {d.phone}
            </SiteLink>
          )}
        </Line>
        <Line label={siteMessages.directoryEmail}>
          {d.email && (
            <SiteLink link={{ kind: "email", address: d.email }} className={linkClass}>
              {d.email}
            </SiteLink>
          )}
        </Line>
        <Line label={siteMessages.directoryLocation}>{d.location}</Line>
        <Line label={siteMessages.directoryHours}>{d.hours}</Line>
        <Line label={siteMessages.directoryManager}>{d.manager}</Line>
        <Line label={siteMessages.directoryParent}>{d.parent && withAcronym(d.parent)}</Line>
      </dl>
    </>
  );
}

function SystemItem({ item: s }: { item: PublicSystem }) {
  return (
    <>
      <p className="font-semibold">
        <SiteLink link={{ kind: "url", href: s.url }} className={linkClass}>
          {s.name}
        </SiteLink>
      </p>
      {s.description !== undefined && <p>{s.description}</p>}
      <dl>
        <Line label={siteMessages.directoryDepartment}>{s.department && withAcronym(s.department)}</Line>
        <Line label={siteMessages.directoryType}>
          {s.internal === undefined
            ? undefined
            : s.internal
              ? siteMessages.directoryInternal
              : siteMessages.directoryExternal}
        </Line>
      </dl>
    </>
  );
}

type Item = { id: number; categoryId?: number };

/**
 * Itens separados por categoria, na ordem recebida. Os sem categoria vêm antes do primeiro
 * subtítulo, para não parecerem da categoria anterior.
 */
function groupsOf<T extends Item>(items: readonly T[], categories: Data["categories"]) {
  const groups = new Map<number | null, T[]>([[null, []]]);
  for (const item of items) {
    const id = item.categoryId !== undefined && categories.has(item.categoryId) ? item.categoryId : null;
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return [...groups].filter(([, list]) => list.length > 0);
}

function Items<T extends Item>({
  items,
  categories,
  level,
  render,
}: {
  items: readonly T[];
  categories: Data["categories"];
  level: 2 | 3 | 4;
  render: (item: T) => ReactNode;
}) {
  const Heading = `h${level}` as const;
  return groupsOf(items, categories).map(([id, list]) => (
    <div key={id ?? "none"} className="flex flex-col gap-2">
      {id !== null && <Heading className="text-lg font-semibold">{categories.get(id)}</Heading>}
      <ul className="grid grid-cols-1 gap-3 @xl/dir:grid-cols-2 @4xl/dir:grid-cols-3">
        {list.map((item) => (
          <li
            key={item.id}
            className="min-w-0 rounded-[var(--nx-radius-sm)] border border-current/30 p-3 [overflow-wrap:anywhere]"
          >
            {render(item)}
          </li>
        ))}
      </ul>
    </div>
  ));
}

const departmentItem = (d: PublicDepartment) => <DepartmentItem item={d} />;
const systemItem = (s: PublicSystem) => <SystemItem item={s} />;

interface ResultsProps {
  found: Pick<Data, "departments" | "systems">;
  categories: Data["categories"];
  /** Com os dois tipos, cada um ganha um título. */
  split: boolean;
  level: 2 | 3;
}

/** Memorizada: enquanto se digita, a lista só é refeita quando o resultado muda. */
const Results = memo(function Results({ found, categories, split, level }: ResultsProps) {
  const Heading = `h${level}` as const;
  const inner = split ? ((level + 1) as 3 | 4) : level;
  const { departments, systems } = found;
  return (
    <>
      {departments.length > 0 && (
        <div className="flex flex-col gap-4">
          {split && <Heading className="text-xl font-semibold">{siteMessages.directoryDepartments}</Heading>}
          <Items items={departments} categories={categories} level={inner} render={departmentItem} />
        </div>
      )}
      {systems.length > 0 && (
        <div className="flex flex-col gap-4">
          {split && <Heading className="text-xl font-semibold">{siteMessages.directorySystems}</Heading>}
          <Items items={systems} categories={categories} level={inner} render={systemItem} />
        </div>
      )}
    </>
  );
});

// ---------------------------------------------------------------- lista

export interface DirectoryListProps {
  /** Rota com os filtros do bloco. Quem usa troca a `key` quando ela ou a sessão muda. */
  path: string;
  /** Pede como visitante sem login, mesmo com sessão (canvas e pré-visualização do painel). */
  anonymous: boolean;
  /** No painel (canvas e pré-visualização), onde a sessão do site não vale. */
  panel: boolean;
  placeholder: string | null;
  /** Nível do primeiro título dentro do bloco. */
  headingLevel: 2 | 3;
}

const EMPTY = { departments: [], systems: [] };

export function DirectoryList({ path, anonymous, panel, placeholder, headingLevel }: DirectoryListProps) {
  const inputId = `nx-dirq-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [term, setTerm] = useState("");
  // com milhares de itens, a digitação não espera a lista ser redesenhada
  const applied = useDeferredValue(term);

  useEffect(() => {
    void attempt; // só dispara a nova busca
    const ctrl = new AbortController();
    setView({ kind: "loading" });
    loadDirectory(path, anonymous, panel, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setView({ kind: "ready", data });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setView({ kind: "failed", offline: err instanceof PublicApiError && err.code === "network" });
      });
    return () => ctrl.abort();
  }, [path, anonymous, panel, attempt]);

  const data = view.kind === "ready" ? view.data : null;
  const found = useMemo(() => (data ? searchDirectory(data, applied) : EMPTY), [data, applied]);
  const count = found.departments.length + found.systems.length;
  const empty = data !== null && data.departments.length + data.systems.length === 0;

  let status = "";
  if (view.kind === "loading") status = siteMessages.loading;
  else if (empty) status = siteMessages.directoryEmpty;
  else if (data) status = count === 0 ? directoryNoResults(applied) : directoryResults(count);

  return (
    <div ref={root} tabIndex={-1} className="flex flex-col gap-4">
      {data && !empty && (
        <search className="flex flex-col gap-1">
          <label htmlFor={inputId} className="font-medium">
            {siteMessages.directorySearch}
          </label>
          <input
            id={inputId}
            type="search"
            value={term}
            maxLength={120}
            autoComplete="off"
            {...(placeholder !== null ? { placeholder } : {})}
            onChange={(e) => setTerm(e.target.value)}
            className="min-h-10 w-full max-w-xl rounded-[var(--nx-radius-sm)] border border-current bg-transparent px-3 py-2 placeholder:text-current placeholder:italic placeholder:opacity-100"
          />
        </search>
      )}
      {/* a mesma região do começo ao fim: cada mudança de texto é anunciada */}
      <p role="status" aria-live="polite" className="[overflow-wrap:anywhere]">
        {status}
      </p>
      {view.kind === "failed" && (
        <LoadFailure
          offline={view.offline}
          onRetry={() => {
            // o botão some: o foco fica no bloco
            root.current?.focus();
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {data && (
        <Results
          found={found}
          categories={data.categories}
          split={data.departments.length > 0 && data.systems.length > 0}
          level={headingLevel}
        />
      )}
    </div>
  );
}
