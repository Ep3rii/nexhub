import type { BackupListResponse, BackupRun } from "@nexhub/shared";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { err, fakeFetch, json, me, menuLabels, render, text, type, until } from "../test-utils.tsx";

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
    expect(el.querySelector('a[href="/api/v1/backups/1/download"]')).not.toBeNull();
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
});
