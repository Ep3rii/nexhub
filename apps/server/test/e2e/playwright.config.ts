import { defineConfig } from "@playwright/test";
import { E2E_PROJECTS, suiteConfig } from "./env.ts";

// E2E do painel e do site contra o build instalado pelo setup.mjs. Todos os specs no Chromium;
// editor-csp, editor-keyboard e editor-dnd também no Firefox (research R21).
export default defineConfig(suiteConfig("e2e", import.meta.dirname, E2E_PROJECTS));
