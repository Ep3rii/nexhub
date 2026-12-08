import {
  type DirectoryVisibility,
  type DirectoryVisibilitySettings,
  directoryVisibilityUpdateSchema,
} from "@nexhub/shared/schemas/directory-visibility";
import { act } from "react";
import { buttonByText, err, fakeFetch, type Handler, json, me, render, until } from "../../test-utils.tsx";

/** Peças dos testes da tela "Visibilidade dos campos" (T135): API simulada e ações na tela. */

export const PATH = "/admin/diretorio/visibilidade";
export const ROUTE = "/directory/visibility";

type Setting = DirectoryVisibilitySettings["department"][number];
export const setting = (
  field: string,
  label: string,
  visibility: DirectoryVisibility = "public",
  version = 1,
): Setting => ({ field, label, visibility, version });

/** Campos gravados; `changes` troca a linha de um departamento por outra. */
export const stored = (...changes: Setting[]): DirectoryVisibilitySettings => ({
  department: [
    setting("category", "Categoria"),
    setting("extension", "Ramal"),
    setting("email", "E-mail"),
    setting("manager", "Responsável", "hidden"),
  ].map((row) => changes.find((change) => change.field === row.field) ?? row),
  system: [setting("url", "Endereço"), setting("category", "Categoria")],
});

export const versionMismatch: Handler = () => json(409, err("conflict", { reason: "version_mismatch" }));

export async function open(routes: { get: Handler | Handler[]; put?: Handler[] }) {
  const sent: unknown[] = [];
  const put = (routes.put ?? []).map(
    (respond): Handler =>
      (init) => {
        sent.push(directoryVisibilityUpdateSchema.parse(JSON.parse(String(init?.body))));
        return respond(init);
      },
  );
  const { calls } = fakeFetch({
    "GET /auth/me": () => json(200, me()),
    [`GET ${ROUTE}`]: routes.get,
    [`PUT ${ROUTE}`]: put,
  });
  const el = await render(PATH);
  await until(() => el.querySelector("main select, main [role=alert]") !== null);
  return { el, sent, calls };
}

export const select = (id: string) => document.getElementById(id) as HTMLSelectElement;
export const alerts = (el: ParentNode) =>
  [...el.querySelectorAll("main [role=alert]")].map((a) => a.textContent);
export const click = (label: string) => act(() => buttonByText(label)?.click());

export function choose(id: string, visibility: DirectoryVisibility) {
  act(() => {
    select(id).value = visibility;
    select(id).dispatchEvent(new Event("change", { bubbles: true }));
  });
}
