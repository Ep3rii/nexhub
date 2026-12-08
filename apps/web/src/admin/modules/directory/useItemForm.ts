import { type DirectoryKind, directorySavedSchema } from "@nexhub/shared/schemas/directory";
import { type FormEvent, useRef, useState } from "react";
import { navigate } from "../../../router/index.ts";
import { useToast } from "../../../ui/index.ts";
import { describeError } from "../../api/client.ts";
import { useSession } from "../../session.tsx";
import { useSubmit } from "../common.tsx";
import { explain, issuesByField } from "./errors.ts";

type Draft = Record<string, string | boolean>;

type Parsed =
  | { success: true; data: unknown }
  | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };

export interface ItemFormConfig<T, D extends Draft> {
  kind: DirectoryKind;
  collection: "departments" | "systems";
  listPath: string;
  /** "Departamento" ou "Sistema". */
  noun: string;
  empty: D;
  toDraft: (item: T) => D;
  /** Campos com o id de um vínculo: "" = sem vínculo (`null`). */
  linkKeys: readonly string[];
  itemSchema: { parse(value: unknown): T };
  createSchema: { safeParse(value: unknown): Parsed };
  patchSchema: { safeParse(value: unknown): Parsed };
}

/**
 * Formulário de departamento ou sistema (T134). O que a pessoa digita fica no rascunho, separado do
 * item gravado (`base`); salvar envia só os campos alterados. Num conflito de versão, o item atual é
 * lido de novo: os campos em que a pessoa não mexeu recebem o valor novo, os que ela mudou continuam
 * como estão, e `clashes` lista os que a outra pessoa também mudou. Nada digitado se perde.
 */
export function useItemForm<T extends { id: number; version: number }, D extends Draft>(
  config: ItemFormConfig<T, D>,
  item: T | null,
) {
  const { api } = useSession();
  const toast = useToast();
  const [base, setBase] = useState(item);
  const [draft, setDraft] = useState<D>(() => (item ? config.toDraft(item) : config.empty));
  const [conflict, setConflict] = useState<{ clashes: string[] } | null>(null);
  const [merging, setMerging] = useState(false);
  const submitState = useSubmit({ conflictProblem: false, onConflict: () => void merge() });
  const { run, setFields, setProblem } = submitState;
  // salvar de novo no meio da leitura do item atual juntaria o rascunho com uma base velha
  const busy = submitState.busy || merging;
  // o que está digitado quando a leitura termina (a pessoa pode continuar digitando durante ela)
  const typed = useRef(draft);
  typed.current = draft;

  async function merge() {
    if (!base) return;
    setMerging(true);
    setConflict(null); // o aviso de um conflito novo é anunciado de novo
    try {
      const latest = await api.get(`/directory/${config.collection}/${base.id}`, config.itemSchema);
      const before = config.toDraft(base);
      const now = config.toDraft(latest);
      const keys = Object.keys(now);
      const mine = typed.current;
      const changed = keys.filter((k) => mine[k] !== before[k]);
      setDraft({ ...now, ...Object.fromEntries(changed.map((k) => [k, mine[k]])) } as D);
      setBase(latest);
      setConflict({ clashes: changed.filter((k) => now[k] !== before[k] && now[k] !== mine[k]) });
    } catch (err) {
      // ex.: item excluído por outra pessoa; o que foi digitado continua na tela
      setProblem(describeError(err));
    } finally {
      setMerging(false);
    }
  }

  function bodyOf(keys: string[]) {
    return Object.fromEntries(
      keys.map((k) => [k, config.linkKeys.includes(k) ? (draft[k] ? Number(draft[k]) : null) : draft[k]]),
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const before = base ? config.toDraft(base) : null;
    const keys = Object.keys(draft).filter((k) => !before || draft[k] !== before[k]);
    if (before && keys.length === 0) {
      setFields(undefined);
      toast({ title: "Nenhuma alteração para salvar" });
      return;
    }
    const parsed = base
      ? config.patchSchema.safeParse({ ...bodyOf(keys), version: base.version })
      : config.createSchema.safeParse(bodyOf(keys));
    if (!parsed.success) {
      setProblem(null);
      setFields(issuesByField(parsed.error.issues));
      return;
    }
    const url = `/directory/${config.collection}`;
    const saved = await run(() =>
      explain(config.kind, () =>
        base
          ? api.patch(`${url}/${base.id}`, parsed.data, directorySavedSchema)
          : api.post(url, parsed.data, directorySavedSchema),
      ),
    );
    if (!saved) return;
    toast({ title: base ? "Alterações salvas" : `${config.noun} criado`, variant: "success" });
    navigate(config.listPath);
  }

  const set = <K extends keyof D>(key: K, value: D[K]) => setDraft((d) => ({ ...d, [key]: value }));

  return { ...submitState, busy, base, draft, set, conflict, submit };
}
