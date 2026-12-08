import { type ApiSession, api } from "./helpers.ts";

type Listed = { items: Array<{ id: number; version: number }> };

async function deleteAll(session: ApiSession, path: string, query: string): Promise<void> {
  for (;;) {
    const { items } = await api<Listed>(session, "GET", `${path}${query}`);
    if (items.length === 0) return;
    for (const { id, version } of items) await api(session, "DELETE", `${path}/${id}?version=${version}`);
  }
}

/** Apaga tudo do diretório, em páginas: os outros specs esperam o cadastro vazio. */
export async function clearDirectory(session: ApiSession): Promise<void> {
  await deleteAll(session, "/directory/systems", "?pageSize=100");
  await deleteAll(session, "/directory/departments", "?pageSize=100");
  await deleteAll(session, "/directory/categories", "");
}
