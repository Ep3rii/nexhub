import { statfsSync } from "node:fs";
import type { CoreContext, Router } from "../../core/modules/types.ts";

export interface DiskInfo {
  freeBytes: number;
  totalBytes: number;
}

export type DiskProbe = (dir: string) => DiskInfo;

/** "Disco baixo": menos de 1 GiB livre ou menos de 5% do volume (o backup precisa de espaço). */
export const LOW_DISK_BYTES = 1024 ** 3;
export const LOW_DISK_RATIO = 0.05;

export const statfsProbe: DiskProbe = (dir) => {
  const s = statfsSync(dir);
  return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
};

export function isDiskLow({ freeBytes, totalBytes }: DiskInfo): boolean {
  return freeBytes < LOW_DISK_BYTES || (totalBytes > 0 && freeBytes / totalBytes < LOW_DISK_RATIO);
}

/**
 * `GET /api/v1/health` (FR-009): sem autenticação e sem dados internos (versões, caminhos,
 * números). Durante a troca da restauração responde `503` sem tocar no banco.
 */
export function systemRoutes(r: Router, ctx: CoreContext, diskProbe: DiskProbe): void {
  r.get("/health", { access: { public: true }, fixture: { expect: 200 } }, (c) => {
    c.header("Cache-Control", "no-store");
    if (ctx.maintenance.active || !ctx.db.isOpen) {
      return c.json({ status: "unavailable" }, 503);
    }
    try {
      ctx.db.get().prepare("SELECT 1").get();
    } catch (err) {
      ctx.logger.error("health: banco inacessível", { err });
      return c.json({ status: "unavailable" }, 503);
    }
    let disk: "ok" | "low" = "ok";
    try {
      disk = isDiskLow(diskProbe(ctx.config.dataDir)) ? "low" : "ok";
    } catch (err) {
      ctx.logger.warn("health: não foi possível medir o disco", { err });
      disk = "low";
    }
    return c.json({ status: "ok", db: "ok", disk });
  });
}
