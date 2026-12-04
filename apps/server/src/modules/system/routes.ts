import { statfsSync } from "node:fs";
import type { CoreContext, Router } from "../../core/modules/types.ts";
import type { SettingsService } from "../service-contracts.ts";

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
/** Cor do tema do PWA (a mesma do painel). */
export const THEME_COLOR = "#1B1D5C"; // Nexhub Navy (design/marca)

/** Nome curto para a tela inicial do celular (o manifest recomenda até 12 caracteres). */
export function shortName(name: string): string {
  if (name.length <= 12) return name;
  const first = name.split(/\s+/)[0] ?? name;
  return first.length <= 12 ? first : `${name.slice(0, 11)}…`;
}

export function systemRoutes(r: Router, ctx: CoreContext, diskProbe: DiskProbe): void {
  const siteName = () => ctx.service<SettingsService>("system").get("site.name").value;

  // FR-060: o site público só recebe o nome; nada de versões, caminhos ou dados internos
  r.get("/public/site", { access: { public: true }, ipRestricted: false, fixture: { expect: 200 } }, (c) => {
    c.header("Cache-Control", "no-cache");
    return c.json({ name: siteName() });
  });

  // manifest do PWA (T107a) com o nome atual: muda junto com o nome do site, sem novo build
  r.get(
    "/public/manifest.webmanifest",
    { access: { public: true }, ipRestricted: false, fixture: { expect: 200 } },
    (c) => {
      const name = siteName();
      c.header("Cache-Control", "no-cache");
      c.header("Content-Type", "application/manifest+json; charset=utf-8");
      return c.body(
        JSON.stringify({
          name,
          short_name: shortName(name),
          description: `Intranet — ${name}`,
          lang: "pt-BR",
          start_url: "/#/",
          scope: "/",
          display: "standalone",
          background_color: "#F4F6FB",
          theme_color: THEME_COLOR,
          icons: [
            { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
            { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
            { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
            { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          ],
        }),
      );
    },
  );

  r.get(
    "/health",
    { access: { public: true }, ipRestricted: false, duringMaintenance: true, fixture: { expect: 200 } },
    (c) => {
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
    },
  );
}
