import { defineConfig } from "@playwright/test";
import { suiteConfig } from "../e2e/env.ts";

// Acessibilidade (axe + teclado) das telas do painel, SC-009 / T110.
export default defineConfig(suiteConfig("a11y", import.meta.dirname));
