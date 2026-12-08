import type { Doc } from "@nexhub/shared/site/doc";
import { createContext, type ReactNode, use, useCallback, useMemo, useReducer, useRef } from "react";
import {
  applyCommand,
  type CommandResult,
  createEditorState,
  type EditorCommand,
  type EditorEnv,
  type EditorState,
  editorReducer,
} from "./state.ts";
import { buildIndex, type TreeIndex } from "./tree-index.ts";

/**
 * Ligação do modelo ao React (research R22): `useReducer` com contexto, sem biblioteca de estado.
 * `run` aplica o comando sobre o estado mais recente e devolve o resultado na hora (o motivo de
 * um comando inválido vai para o anúncio `aria-live`); o índice é derivado com `useMemo`.
 */
export type EditorModel = {
  state: EditorState;
  index: TreeIndex;
  run: (command: EditorCommand) => CommandResult;
};

export function useEditorModel(initial: Doc, env: EditorEnv): EditorModel {
  const [state, dispatch] = useReducer(editorReducer, initial, createEditorState);
  // Estado e ambiente mais recentes: comandos seguidos no mesmo evento enxergam um ao outro.
  const latest = useRef(state);
  const envRef = useRef(env);
  envRef.current = env;

  const run = useCallback((command: EditorCommand): CommandResult => {
    const result = applyCommand(latest.current, command, envRef.current);
    if (result.ok && result.state !== latest.current) {
      latest.current = result.state;
      dispatch({ type: "commit", state: result.state });
    }
    return result;
  }, []);

  const index = useMemo(() => buildIndex(state.doc), [state.doc]);
  return useMemo(() => ({ state, index, run }), [state, index, run]);
}

const EditorModelContext = createContext<EditorModel | null>(null);

export function EditorModelProvider({ model, children }: { model: EditorModel; children: ReactNode }) {
  return <EditorModelContext value={model}>{children}</EditorModelContext>;
}

export function useEditor(): EditorModel {
  const model = use(EditorModelContext);
  if (!model) throw new Error("useEditor fora do EditorModelProvider.");
  return model;
}
