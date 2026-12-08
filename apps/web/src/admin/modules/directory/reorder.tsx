import type { DirectoryCollection } from "@nexhub/shared/schemas/directory";
import { ArrowDown, ArrowUp } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "../../../ui/index.ts";
import { useSession } from "../../session.tsx";
import { type DirectoryEntity, explain } from "./errors.ts";

type Direction = "up" | "down";

export interface MoveTarget {
  id: number;
  name: string;
}

export interface MoveScope {
  collection: DirectoryCollection;
  entity: DirectoryEntity;
  scope: Record<string, unknown>;
  /** Todos os ids do escopo, na ordem atual do servidor (a tela pode mostrar só uma página). */
  loadIds: () => Promise<number[]>;
}

/**
 * Reordenar com botões subir/descer (T134): troca o item com o vizinho na ordem atual do servidor,
 * grava, recarrega a lista, devolve o foco ao botão do item movido e anuncia a posição nova.
 * `rows` são as linhas na tela: quando mudam, o foco pendente é aplicado.
 */
export function useReorder({
  container,
  rows,
  run,
  reload,
}: {
  container: RefObject<HTMLElement | null>;
  rows: unknown;
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  /** Recarrega a lista; `index` é a posição nova do item (para ir à página dele). */
  reload: (index?: number) => Promise<void>;
}) {
  const { api } = useSession();
  const [status, setStatus] = useState("");
  const moving = useRef(false);
  const pending = useRef<{ id: number; direction: Direction } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: roda quando as linhas na tela mudam
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    const find = (d: Direction) =>
      container.current?.querySelector<HTMLButtonElement>(`button[data-move="${d}:${p.id}"]:not(:disabled)`);
    // na ponta da lista o botão usado fica desabilitado: o foco vai para o outro
    const target = find(p.direction) ?? find(p.direction === "up" ? "down" : "up");
    if (!target) return;
    pending.current = null;
    // a pessoa já foi para outro controle: não rouba o foco
    const active = document.activeElement;
    if (active && active !== document.body && !active.matches(`[data-move$=":${p.id}"]`)) return;
    target.focus();
  }, [rows]);

  async function move(item: MoveTarget, direction: Direction, where: MoveScope) {
    // os botões não são desabilitados durante o envio (perderiam o foco): o segundo clique é ignorado
    if (moving.current) return;
    moving.current = true;
    setStatus("");
    try {
      const done = await run(() =>
        explain(where.entity, async () => {
          const ids = await where.loadIds();
          const from = ids.indexOf(item.id);
          const to = direction === "up" ? from - 1 : from + 1;
          const other = ids[to];
          // a lista mudou e não há mais para onde mover: só recarrega
          if (from < 0 || other === undefined) return { index: from, total: ids.length, moved: false };
          ids[to] = item.id;
          ids[from] = other;
          await api.put(`/directory/${where.collection}/order`, { scope: where.scope, ids }, null);
          return { index: to, total: ids.length, moved: true };
        }),
      );
      pending.current = { id: item.id, direction };
      await reload(done && done.index >= 0 ? done.index : undefined);
      if (done)
        setStatus(
          done.moved
            ? `${item.name}: agora na posição ${done.index + 1} de ${done.total}.`
            : "A lista mudou e foi atualizada. Confira a ordem.",
        );
    } finally {
      moving.current = false;
    }
  }

  return { status, move };
}

export function ReorderStatus({ children }: { children: string }) {
  return (
    <p role="status" aria-live="polite" className="min-h-6 text-sm text-ink-900">
      {children}
    </p>
  );
}

export function MoveButtons({
  item,
  first,
  last,
  onMove,
}: {
  item: MoveTarget;
  first: boolean;
  last: boolean;
  onMove: (direction: Direction) => void;
}) {
  return (
    <span className="flex gap-1">
      <Button
        variant="ghost"
        className="px-2"
        data-move={`up:${item.id}`}
        aria-label={`Subir ${item.name}`}
        disabled={first}
        onClick={() => onMove("up")}
      >
        <ArrowUp aria-hidden="true" className="size-4" />
      </Button>
      <Button
        variant="ghost"
        className="px-2"
        data-move={`down:${item.id}`}
        aria-label={`Descer ${item.name}`}
        disabled={last}
        onClick={() => onMove("down")}
      >
        <ArrowDown aria-hidden="true" className="size-4" />
      </Button>
    </span>
  );
}

/**
 * Depois de uma linha sumir (excluída ou fora do filtro), o foco perdido volta ao título da tela.
 * Confere duas vezes: na primeira, a linha ou o diálogo ainda podem estar saindo da tela.
 */
export function rescueFocus(container: RefObject<HTMLElement | null>) {
  const check = () => {
    const active = document.activeElement;
    if (!active || active === document.body) container.current?.querySelector("h1")?.focus();
  };
  setTimeout(check, 0);
  setTimeout(check, 100);
}
