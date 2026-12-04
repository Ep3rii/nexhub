import { readFileSync } from "node:fs";

/** Versão da aplicação: injetada no build (`build.mjs`); em desenvolvimento, lida do package.json. */
declare const __NEXHUB_APP_VERSION__: string | undefined;

function devVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../../../../package.json", import.meta.url), "utf8")) as {
      version?: string;
    };
    return pkg.version ?? "0.0.0-dev";
  } catch {
    return "0.0.0-dev";
  }
}

export const APP_VERSION: string =
  typeof __NEXHUB_APP_VERSION__ === "string" ? __NEXHUB_APP_VERSION__ : devVersion();
