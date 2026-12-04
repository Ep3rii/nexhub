import type { BackupListResponse, BackupRun } from "@nexhub/shared";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  captureDownloads,
  err,
  fakeFetch,
  flush,
  json,
  me,
  menuLabels,
  render,
  text,
  type,
  until,
} from "../test-utils.tsx";

/** Tela de backups (T095) contra a API simulada. */

function run(over: Partial<BackupRun> = {}): BackupRun {
  return {
    id: 1,
    kind: "manual",
    status: "completed",
    fileName: "nexhub-backup-20261202-050000-manual-abcdef.nxbk",
    sizeBytes: 3 * 1024 * 1024,
    appVersion: "0.1.0",
    signature: "valid",
    startedAt: "2026-12-02T05:00:00.000Z",
    finishedAt: "2026-12-02T05:00:10.000Z",
    error: null,
    ...over,
  };
}

function list(over: Partial<BackupListResponse> = {}): BackupListResponse {
  return {
    items: [
      run(),
      run({
        id: 2,
        kind: "uploaded",
        signature: "unverified",
        fileName: "nexhub-backup-20261201-050000-uploaded-zzzzzz.nxbk",
      }),
    ],
    schedule: { enabled: true, time: "02:00", retentionDays: 14 },
    scheduleVersion: 3,
    lastSuccessAt: "2026-12-02T05:00:10.000Z",
    alert: null,
    running: false,
    ...over,
  };
}

const body = (init: RequestInit | undefined) => JSON.parse(String(init?.body));
const button = (label: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === label,
  );
const dialog = () => document.body.querySelector<HTMLElement>('[role="alertdialog"]');
const inDialog = (label: string) =>
  [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (b) => b.textContent?.trim() === label,
  );

describe("backups", () => {
  it("só administrador vê o menu; a lista mostra tipo, tamanho e procedência", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": () => json(200, list()),
    });
    const el = await render("/admin/backups");
    await until(() => text(el).includes("Não verificado"));

    expect(menuLabels(el)).toContain("Backups");
    expect(text(el)).toContain("Manual");
    expect(text(el)).toContain("Enviado");
    expect(text(el)).toContain("3,0 MB");
    expect(text(el)).toContain("Verificado");
    expect(el.querySelector('button[aria-label^="Baixar backup"]')).not.toBeNull();
  });

  it("quem não é administrador não vê o item nem abre a tela", async () => {
    fakeFetch({
      "GET /auth/me": () =>
        json(
          200,
          me({ isAdmin: false, user: { ...me().user, role: { id: 2, name: "Editor", isSystem: false } } }),
        ),
    });
    const el = await render("/admin/backups");
    expect(menuLabels(el)).not.toContain("Backups");
    expect(text(el)).toContain("Você não tem permissão para acessar esta tela.");
  });

  it("alerta de backup atrasado e de falha do automático", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": [() => json(200, list({ alert: "stale" }))],
    });
    const el = await render("/admin/backups");
    await until(() => text(el).includes("Backup atrasado"));
    expect(text(el)).toContain("Não há backup concluído há mais de 2 dias");
  });

  it("gerar agora chama a API e recarrega a lista", async () => {
    const { calls } = fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": () => json(200, list()),
      "POST /backups": () => json(202, { id: 3 }),
    });
    const el = await render("/admin/backups");
    await until(() => button("Gerar backup agora") !== undefined && text(el).includes("Manual"));
    act(() => button("Gerar backup agora")?.click());
    await until(() => calls.includes("POST /backups"));
    await until(() => calls.filter((c) => c === "GET /backups").length >= 2);
    expect(text(document.body)).toContain("Backup iniciado");
  });

  it("restaurar backup não verificado exige a confirmação digitada, a senha e o aceite", async () => {
    let sent: unknown;
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": () => json(200, list()),
      "POST /backups/2/restore": [
        () =>
          json(
            400,
            err("validation", {
              reason: "bad_backup_password",
              message: "Senha de backup incorreta.",
              fields: { backupPassword: "Senha de backup incorreta." },
            }),
          ),
        (init) => {
          sent = body(init);
          return json(202, { restoreId: "r1" });
        },
      ],
    });
    const el = await render("/admin/backups");
    await until(() => el.querySelector('button[aria-label^="Restaurar backup"]') !== null);
    const restoreButtons = el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Restaurar backup"]');
    act(() => restoreButtons[1]?.click());
    await until(() => dialog() !== null);
    expect(text(dialog() as HTMLElement)).toContain("Backup não verificado");

    act(() => inDialog("Restaurar")?.click());
    await until(() => text(dialog() as HTMLElement).includes("Digite RESTAURAR, em maiúsculas."));
    expect(text(dialog() as HTMLElement)).toContain("Confirme que quer restaurar um backup não verificado.");

    type(document.body.querySelector("#restore-confirm") as HTMLInputElement, "RESTAURAR");
    type(document.body.querySelector("#restore-password") as HTMLInputElement, "errada-mas-longa");
    act(() => (document.body.querySelector("#restore-accept") as HTMLButtonElement).click());
    act(() => inDialog("Restaurar")?.click());
    await until(() => text(dialog() as HTMLElement).includes("Senha de backup incorreta."));
    expect((document.body.querySelector("#restore-password") as HTMLInputElement).value).toBe("");
    // o código de referência aparece junto do resumo de erros por campo (revisão T118 h)
    expect(text(dialog() as HTMLElement)).toContain("Código de referência: ref-1");

    type(document.body.querySelector("#restore-password") as HTMLInputElement, "a-senha-certa-123");
    act(() => inDialog("Restaurar")?.click());
    await until(() => sent !== undefined);
    expect(sent).toEqual({
      confirm: "RESTAURAR",
      backupPassword: "a-senha-certa-123",
      acceptUnverified: true,
    });
    await until(() => text(el).includes("Restauração em andamento"));
  });

  it("agendamento envia a versão; troca de senha confere a confirmação antes de enviar", async () => {
    let schedule: unknown;
    let password: unknown;
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": () => json(200, list()),
      "PUT /backups/schedule": (init) => {
        schedule = body(init);
        return json(200, { schedule: { enabled: true, time: "03:30", retentionDays: 30 }, version: 4 });
      },
      "PUT /backups/password": (init) => {
        password = body(init);
        return new Response(null, { status: 204 });
      },
    });
    const el = await render("/admin/backups");
    await until(() => el.querySelector("#schedule-time") !== null);

    type(el.querySelector("#schedule-time") as HTMLInputElement, "03:30");
    type(el.querySelector("#schedule-retention") as HTMLInputElement, "30");
    act(() => button("Salvar agendamento")?.click());
    await until(() => schedule !== undefined);
    expect(schedule).toEqual({ enabled: true, time: "03:30", retentionDays: 30, version: 3 });

    type(el.querySelector("#backup-current") as HTMLInputElement, "senha-atual-do-backup");
    type(el.querySelector("#backup-new") as HTMLInputElement, "senha-nova-do-backup");
    type(el.querySelector("#backup-confirm") as HTMLInputElement, "outra-coisa-qualquer");
    act(() => button("Trocar senha de backup")?.click());
    await until(() => text(el).includes("A confirmação não confere com a senha nova."));
    expect(password).toBeUndefined();

    type(el.querySelector("#backup-confirm") as HTMLInputElement, "senha-nova-do-backup");
    act(() => button("Trocar senha de backup")?.click());
    await until(() => password !== undefined);
    expect(password).toEqual({
      currentPassword: "senha-atual-do-backup",
      newPassword: "senha-nova-do-backup",
    });
    expect(text(el)).toContain("Sem a senha de backup nenhum backup pode ser restaurado");
  });

  it("o resumo de erros leva o foco a cada campo, inclusive à caixa de aceite (revisão T118 d)", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": () => json(200, list()),
    });
    const el = await render("/admin/backups");
    await until(() => el.querySelector('button[aria-label^="Restaurar backup"]') !== null);
    act(() => el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Restaurar backup"]')[1]?.click());
    await until(() => dialog() !== null);
    act(() => inDialog("Restaurar")?.click());
    await until(() => text(dialog() as HTMLElement).includes("Digite RESTAURAR"));

    const links = [...(dialog() as HTMLElement).querySelectorAll<HTMLAnchorElement>('[role="alert"] a')];
    const target = (label: string) => links.find((a) => a.textContent?.startsWith(label));
    act(() => target("Confirmação")?.click());
    expect(document.activeElement?.id).toBe("restore-confirm");
    act(() => target("Senha de backup")?.click());
    expect(document.activeElement?.id).toBe("restore-password");
    act(() => target("Backup não verificado")?.click());
    expect(document.activeElement?.id).toBe("restore-accept");
    // a caixa mostra o próprio erro, ligado por aria-describedby
    const box = document.body.querySelector("#restore-accept") as HTMLElement;
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(box.getAttribute("aria-describedby") ?? "")?.textContent).toContain(
      "Confirme que quer restaurar",
    );

    // senha de backup e agendamento (com o diálogo fechado)
    act(() => inDialog("Cancelar")?.click());
    await until(() => dialog() === null);
    type(el.querySelector("#backup-new") as HTMLInputElement, "curta");
    act(() => button("Trocar senha de backup")?.click());
    await until(() => text(el).includes("Senha atual: Informe"));
    const pwLink = [...el.querySelectorAll<HTMLAnchorElement>('[role="alert"] a')].find((a) =>
      a.textContent?.startsWith("Senha nova"),
    );
    act(() => pwLink?.click());
    expect(document.activeElement?.id).toBe("backup-new");

    type(el.querySelector("#schedule-retention") as HTMLInputElement, "0");
    act(() => button("Salvar agendamento")?.click());
    await until(() => text(el).includes("Guardar por: Informe"));
    const schedLink = [...el.querySelectorAll<HTMLAnchorElement>('[role="alert"] a')].find((a) =>
      a.textContent?.startsWith("Guardar por"),
    );
    act(() => schedLink?.click());
    expect(document.activeElement?.id).toBe("schedule-retention");
  });

  it("baixar confere o backup antes e usa o link direto (sem carregar na memória); se a API recusar, mostra o erro (revisão T118 j)", async () => {
    const saved = captureDownloads();
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": () => json(200, list()),
      "GET /backups/1": [
        () => json(200, list().items[0]),
        () => json(404, err("not_found", { message: "Arquivo do backup não encontrado.", ref: "ref-dl" })),
      ],
    });
    const el = await render("/admin/backups");
    await until(() => el.querySelector('button[aria-label^="Baixar backup"]') !== null);
    const baixar = () => el.querySelector<HTMLButtonElement>('button[aria-label^="Baixar backup"]');

    act(() => baixar()?.click());
    await until(() => saved.length > 0);
    expect(saved[0]?.href).toBe("/api/v1/backups/1/download");
    expect(saved[0]?.blob).toBeUndefined();

    act(() => baixar()?.click());
    await until(() => text(el).includes("Arquivo do backup não encontrado."));
    expect(text(el)).toContain("ref-dl");
    expect(saved).toHaveLength(1);
  });

  it("excluir desativa o botão de confirmação enquanto a exclusão está em andamento", async () => {
    let answer: (r: Response) => void = () => {};
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": () => json(200, list()),
      "DELETE /backups/1": () => json(409, err("conflict", { reason: "busy" })),
    });
    const original = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "DELETE"
        ? new Promise<Response>((r) => {
            answer = r;
          })
        : original(input, init)) as typeof fetch;
    const el = await render("/admin/backups");
    await until(() => el.querySelector('button[aria-label^="Excluir backup"]') !== null);
    act(() => el.querySelector<HTMLButtonElement>('button[aria-label^="Excluir backup"]')?.click());
    await until(() => dialog() !== null);
    act(() => inDialog("Excluir")?.click());
    await flush();
    expect(inDialog("Excluir")?.disabled).toBe(true);
    await act(async () => answer(json(409, err("conflict", { reason: "busy" }))));
    await until(() => text(el).includes("Já há um backup ou uma restauração em andamento"));
    expect(dialog()).toBeNull();
  });

  it("agendamento: depois de um conflito, o formulário volta com os valores atuais e avisa (revisão T118 c)", async () => {
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": [
        () => json(200, list()),
        () =>
          json(
            200,
            list({ schedule: { enabled: true, time: "05:00", retentionDays: 7 }, scheduleVersion: 4 }),
          ),
      ],
      "PUT /backups/schedule": () => json(409, err("conflict", { reason: "version_mismatch" })),
    });
    const el = await render("/admin/backups");
    await until(() => el.querySelector("#schedule-time") !== null);
    type(el.querySelector("#schedule-time") as HTMLInputElement, "03:30");
    act(() => button("Salvar agendamento")?.click());
    await until(() => (el.querySelector("#schedule-time") as HTMLInputElement).value === "05:00");
    expect((el.querySelector("#schedule-retention") as HTMLInputElement).value).toBe("7");
    expect(text(el)).toContain("Outra pessoa alterou o agendamento");
  });

  it("restauração interrompida pelo servidor sai de 'em andamento' e avisa com o código (revisão T118 a)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      fakeFetch({
        "GET /auth/me": () => json(200, me()),
        "GET /backups": [
          () => json(200, list()),
          () => json(200, list({ running: true })),
          () => json(503, err("maintenance", { message: "Sistema em manutenção." })),
          () => json(200, list({ running: false })),
        ],
        "POST /backups/1/restore": () => json(202, { restoreId: "rest-42" }),
      });
      const el = await render("/admin/backups");
      await until(() => el.querySelector('button[aria-label^="Restaurar backup"]') !== null);
      act(() => el.querySelector<HTMLButtonElement>('button[aria-label^="Restaurar backup"]')?.click());
      await until(() => dialog() !== null);
      type(document.body.querySelector("#restore-confirm") as HTMLInputElement, "RESTAURAR");
      type(document.body.querySelector("#restore-password") as HTMLInputElement, "a-senha-certa-123");
      act(() => inDialog("Restaurar")?.click());
      await until(() => text(el).includes("Restauração em andamento"));

      for (let i = 0; i < 3; i++) {
        act(() => vi.advanceTimersByTime(2000));
        await flush();
      }
      // o 503 do meio não conta nem aparece como erro: o aviso global de manutenção explica
      await until(() => text(el).includes("A restauração não foi concluída"));
      expect(text(el)).not.toContain("Restauração em andamento");
      expect(text(el)).toContain("rest-42");
      expect(text(el)).toContain("Auditoria");
      expect(el.querySelector<HTMLButtonElement>('button[aria-label^="Restaurar backup"]')?.disabled).toBe(
        false,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("restaurar: fica ocupado enquanto o servidor confere o arquivo e mostra a recusa 422 (revisão T118)", async () => {
    let answer: (r: Response) => void = () => {};
    fakeFetch({
      "GET /auth/me": () => json(200, me()),
      "GET /backups": () => json(200, list()),
    });
    const original = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith("/restore")
        ? new Promise<Response>((r) => {
            answer = r;
          })
        : original(input, init)) as typeof fetch;
    const el = await render("/admin/backups");
    await until(() => el.querySelector('button[aria-label^="Restaurar backup"]') !== null);
    act(() => el.querySelector<HTMLButtonElement>('button[aria-label^="Restaurar backup"]')?.click());
    await until(() => dialog() !== null);
    type(document.body.querySelector("#restore-confirm") as HTMLInputElement, "RESTAURAR");
    type(document.body.querySelector("#restore-password") as HTMLInputElement, "a-senha-certa-123");
    act(() => inDialog("Restaurar")?.click());
    await flush();
    expect(inDialog("Restaurar")?.disabled).toBe(true);
    expect(inDialog("Cancelar")?.disabled).toBe(true);
    expect(text(dialog() as HTMLElement)).toContain("Conferindo o arquivo");

    await act(async () =>
      answer(
        json(
          422,
          err("unprocessable", {
            reason: "invalid_backup",
            message: "O arquivo não é um backup válido.",
            ref: "ref-422",
          }),
        ),
      ),
    );
    await until(() => text(dialog() as HTMLElement).includes("O arquivo não é um backup válido."));
    expect(text(dialog() as HTMLElement)).toContain("ref-422");
    expect(inDialog("Restaurar")?.disabled).toBe(false);
    expect(text(el)).not.toContain("Restauração em andamento");
  });
});
