import { defineConfig } from "@playwright/test";
import { suiteConfig } from "./env.ts";

// E2E do painel contra o build instalado pelo setup.mjs (quickstart, cenários 6–8).
export default defineConfig(suiteConfig("e2e", import.meta.dirname));
