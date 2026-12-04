import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  type WriteStream,
} from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import {
  backupPasswordRequestSchema,
  backupScheduleRequestSchema,
  restoreRequestSchema,
} from "@nexhub/shared";
import type { Context } from "hono";
import { randomToken } from "../../core/crypto/tokens.ts";
import { idParam as idParamOf, readJson, requireSession } from "../../core/http/app.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AppEnv, CoreContext, Router } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";
import { newFileName, readBackupHeader, signatureStatus } from "./format.ts";
import { changeBackupPassword } from "./password.ts";
import { toRunDto } from "./repo.ts";
import { FIXTURES } from "./routes.fixtures.ts";
import { busy } from "./runner.ts";
import { backupAlert } from "./schedule.ts";
import type { BackupService } from "./service.ts";

/**
 * Rotas de backup (T094, contracts/api.md "Backup"): todas só de administrador. Erros técnicos
 * ficam no log; a tela recebe mensagem amigável + id (FR-052).
 */

type C = Context<AppEnv>;

const idParam = (c: C) => idParamOf(c, "Backup não encontrado.");

export function backupRoutes(r: Router, ctx: CoreContext, s: BackupService): void {
  const session = requireSession;
  const settings = () => ctx.service<SettingsService>("system");

  function audit(
    c: C,
    action: string,
    outcome: "success" | "denied" | "error",
    summary: Record<string, unknown>,
    itemId?: number,
  ) {
    const { user } = session(c);
    ctx.audit.record({
      userId: user.id,
      username: user.username,
      action,
      resource: "backup.runs",
      outcome,
      summary,
      ip: c.get("ip"),
      ...(itemId !== undefined ? { itemId: String(itemId) } : {}),
    });
  }

  function completed(id: number) {
    const row = s.repo.get(id);
    if (!row) throw new AppError("not_found", { message: "Backup não encontrado." });
    return row;
  }

  r.get("/backups", { access: { adminOnly: true }, fixture: FIXTURES.list }, (c) => {
    const schedule = settings().get("backup.schedule");
    return c.json({
      items: s.repo.list().map(toRunDto),
      schedule: schedule.value,
      scheduleVersion: schedule.version,
      lastSuccessAt: s.repo.lastSuccessAt(),
      alert: backupAlert(s.repo, ctx.clock()),
      running: s.lock.busy,
    });
  });

  r.post("/backups", { access: { adminOnly: true }, fixture: FIXTURES.create }, (c) => {
    const { id } = s.runner.start("manual", session(c).user.id);
    audit(c, "backup.create", "success", { tipo: "manual" }, id);
    return c.json({ id }, 202);
  });

  r.get("/backups/:id", { access: { adminOnly: true }, fixture: FIXTURES.get }, (c) =>
    c.json(toRunDto(completed(idParam(c)))),
  );

  r.get("/backups/:id/download", { access: { adminOnly: true }, fixture: FIXTURES.download }, (c) => {
    const row = completed(idParam(c));
    if (row.status !== "completed" || !row.file_name)
      throw new AppError("not_found", { message: "Backup não encontrado." });
    const path = s.runner.filePath(row.file_name);
    if (!existsSync(path))
      throw new AppError("not_found", { message: "O arquivo deste backup não existe mais." });
    const stream = createReadStream(path);
    audit(c, "backup.download", "success", { arquivo: row.file_name }, row.id);
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(statSync(path).size),
        "Content-Disposition": `attachment; filename="${row.file_name}"`,
        "Cache-Control": "no-store",
      },
    });
  });

  r.delete("/backups/:id", { access: { adminOnly: true }, fixture: FIXTURES.remove }, (c) => {
    const row = completed(idParam(c));
    if (row.status === "running") {
      throw new AppError("conflict", { reason: "busy", message: "Este backup ainda está em andamento." });
    }
    // sob a trava: um backup ou uma restauração em andamento pode estar lendo este arquivo
    const token = s.lock.tryAcquire();
    if (!token) throw busy();
    try {
      if (row.file_name) rmSync(s.runner.filePath(row.file_name), { force: true });
      s.repo.remove(row.id);
    } finally {
      s.lock.release(token);
    }
    audit(c, "backup.delete", "success", { arquivo: row.file_name, tipo: row.kind }, row.id);
    return c.body(null, 204);
  });

  r.put("/backups/schedule", { access: { adminOnly: true }, fixture: FIXTURES.schedule }, async (c) => {
    const { version, ...value } = await readJson(c, backupScheduleRequestSchema);
    const before = settings().get("backup.schedule").value;
    const next = settings().set("backup.schedule", value, {
      expectedVersion: version,
      updatedBy: session(c).user.id,
    });
    // o agendador lê o horário ao armar o timer: rearma já com o valor novo
    ctx.platform.rescheduleJobs();
    audit(c, "backup.schedule", "success", { de: before, para: value });
    return c.json({ schedule: value, version: next });
  });

  r.put("/backups/password", { access: { adminOnly: true }, fixture: FIXTURES.password }, async (c) => {
    const body = await readJson(c, backupPasswordRequestSchema);
    s.restorer.passwordAttempts.check();
    // sob a trava: uma restauração em andamento desfaria a troca na hora da troca dos arquivos
    const token = s.lock.tryAcquire();
    if (!token) throw busy();
    try {
      await changeBackupPassword(ctx, body.currentPassword, body.newPassword, session(c).user.id);
    } catch (err) {
      if (err instanceof AppError && err.reason === "bad_backup_password") {
        s.restorer.passwordAttempts.fail();
        audit(c, "backup.password_change", "denied", { motivo: "senha atual incorreta" });
        throw new AppError("validation", {
          reason: "bad_backup_password",
          message: "Senha de backup atual incorreta.",
          fields: { currentPassword: "Senha de backup atual incorreta." },
        });
      }
      throw err;
    } finally {
      s.lock.release(token);
    }
    audit(c, "backup.password_change", "success", {});
    return c.body(null, 204);
  });

  r.put(
    "/backups/upload",
    { access: { adminOnly: true }, streamingBody: true, fixture: FIXTURES.upload },
    async (c) => {
      const max = ctx.config.uploadMaxBytes;
      const tooLarge = () =>
        new AppError("payload_too_large", {
          message: `O arquivo passa do limite de ${Math.floor(max / 1024 ** 2)} MB.`,
        });
      const declared = Number(c.req.header("content-length") ?? "0");
      if (declared > max) throw tooLarge();
      const body = c.req.raw.body;
      if (!body) throw new AppError("validation", { message: "Envie o arquivo do backup." });

      mkdirSync(s.runner.dirs.tmp, { recursive: true });
      const tmp = join(s.runner.dirs.tmp, `upload-${randomToken(8)}.partial`);
      let received = 0;
      const counted = Readable.fromWeb(body as unknown as WebReadableStream<Uint8Array>);
      let out: WriteStream | null = null;
      try {
        out = createWriteStream(tmp, { flags: "wx", mode: 0o600 });
        await pipeline(
          counted,
          async function* (source: AsyncIterable<Buffer>) {
            for await (const chunk of source) {
              received += chunk.length;
              if (received > max) throw tooLarge();
              yield chunk;
            }
          },
          out,
        );
        const opened = readBackupHeader(tmp);
        const signature = await signatureStatus(opened, s.runner.signingKey.publicRaw);
        const fileName = newFileName("uploaded", ctx.clock());
        mkdirSync(s.runner.dirs.backups, { recursive: true });
        renameSync(tmp, s.runner.filePath(fileName));
        const id = s.repo.insertCompleted({
          kind: "uploaded",
          fileName,
          size: received,
          sha256: null,
          appVersion: opened.header.appVersion,
          schemaVersions: opened.header.schemaVersions,
          signature,
          startedAt: opened.header.createdAt,
          finishedAt: ctx.clock().toISOString(),
          createdBy: session(c).user.id,
        });
        audit(
          c,
          "backup.upload",
          "success",
          { arquivo: fileName, bytes: received, assinatura: signature },
          id,
        );
        return c.json({ id, signature }, 201);
      } catch (err) {
        // a abertura do arquivo é assíncrona: apagar antes de o stream fechar deixaria um
        // .partial vazio recriado depois do rmSync
        if (out) {
          out.destroy();
          await finished(out).catch(() => {});
        }
        rmSync(tmp, { force: true });
        throw err;
      }
    },
  );

  r.post("/backups/:id/restore", { access: { adminOnly: true }, fixture: FIXTURES.restore }, async (c) => {
    const id = idParam(c);
    const req = await readJson(c, restoreRequestSchema);
    const { user } = session(c);
    const { restoreId } = await s.restorer.start(id, req, {
      userId: user.id,
      username: user.username,
      ip: c.get("ip"),
    });
    return c.json({ restoreId }, 202);
  });
}
