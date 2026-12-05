import { defineConfig } from "@playwright/test";
import { A11Y_PROJECTS, suiteConfig } from "../e2e/env.ts";

// Acessibilidade (axe + teclado) do painel, do site e do construtor (SC-009 da 001; FR-042 e
// SC-006 da 002), nas três larguras: 390, 768 e 1280 px (research R21).
export default defineConfig(suiteConfig("a11y", import.meta.dirname, A11Y_PROJECTS));
