import type { Action } from "@nexhub/shared";
import { describe, expect, it } from "vitest";
import { setupDirectoryImport } from "./helpers/directory-import.ts";

/**
 * Matriz da regra 10 de contracts/csv-diretorio.md (T122): as rotas declaram `view`, e o serviço exige
 * `create` e `edit` conforme o plano, na pré-visualização e na confirmação. Fica fora das fixtures da
 * varredura porque lá cada rota tem um arquivo só.
 */

const FILES = {
  criações: "sigla;nome\nNOVO;Novo",
  atualizações: "sigla;nome\nADM;Outro nome",
  misto: "sigla;nome\nNOVO;Novo\nADM;Outro nome",
  "atualização com categoria nova": "sigla;nome;categoria\nADM;Administração;Nova",
  "sem mudança e recusadas": "sigla;nome;categoria\nADM;Administração;\nX;;Nova",
} as const;
type DeniedAction = "create" | "edit";

/** Ação recusada para cada perfil (sempre com `view`) e arquivo; `null` = aceito. */
const MATRIX: Array<{ granted: Action[]; denied: Record<keyof typeof FILES, DeniedAction | null> }> = [
  {
    granted: ["view"],
    denied: {
      criações: "create",
      atualizações: "edit",
      misto: "create",
      "atualização com categoria nova": "create",
      "sem mudança e recusadas": null,
    },
  },
  {
    granted: ["view", "create"],
    denied: {
      criações: null,
      atualizações: "edit",
      misto: "edit",
      "atualização com categoria nova": "edit",
      "sem mudança e recusadas": null,
    },
  },
  {
    granted: ["view", "edit"],
    denied: {
      criações: "create",
      atualizações: null,
      misto: "create",
      "atualização com categoria nova": "create",
      "sem mudança e recusadas": null,
    },
  },
  {
    granted: ["view", "create", "edit"],
    denied: {
      criações: null,
      atualizações: null,
      misto: null,
      "atualização com categoria nova": null,
      "sem mudança e recusadas": null,
    },
  },
];

const CASES = (["preview", "commit"] as const).flatMap((route) =>
  MATRIX.flatMap(({ granted, denied }) =>
    (Object.keys(FILES) as Array<keyof typeof FILES>).map((file) => ({
      route,
      granted,
      profile: granted.join("+"),
      file,
      denied: denied[file],
    })),
  ),
);

describe("permissões da importação (regra 10)", () => {
  it.each(CASES)("$route, $profile, $file: recusa $denied", async ({ route, granted, file, denied }) => {
    const { t, directory, actor, preview, requestPreview, requestCommit, databaseSnapshot } =
      await setupDirectoryImport();
    directory.createDepartment(actor, { acronym: "ADM", name: "Administração" });
    const session = await t.userSession({
      username: "perfil",
      role: granted.map((action) => ({ resource: "directory.entries", action, scope: "all" as const })),
    });
    const content = FILES[file];
    const { planHash } = await preview("departments", content);
    const itemTables = () => databaseSnapshot().slice(0, 3);
    const before = itemTables();

    const res =
      route === "preview"
        ? await requestPreview("departments", content, session)
        : await requestCommit("departments", content, planHash, session);

    expect(res.status, await res.text()).toBe(denied ? 403 : 200);
    const deniedEvents = t.db
      .get()
      .prepare("SELECT action, username, ip FROM audit_events WHERE outcome = 'denied' ORDER BY id")
      .all();
    expect(deniedEvents).toEqual(
      denied ? [{ action: `directory.entries.${denied}`, username: "perfil", ip: "127.0.0.1" }] : [],
    );
    if (denied || route === "preview") expect(itemTables()).toEqual(before);
  });

  it.each(["preview", "commit"] as const)("%s sem view: a guarda da rota recusa", async (route) => {
    const { t, preview, requestPreview, requestCommit } = await setupDirectoryImport();
    const session = await t.userSession({
      role: (["create", "edit"] as const).map((action) => ({
        resource: "directory.entries",
        action,
        scope: "all",
      })),
    });
    const { planHash } = await preview("departments", FILES.criações);
    const res =
      route === "preview"
        ? await requestPreview("departments", FILES.criações, session)
        : await requestCommit("departments", FILES.criações, planHash, session);
    expect(res.status).toBe(403);
  });
});
