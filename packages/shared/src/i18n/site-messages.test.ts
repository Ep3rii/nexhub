import { describe, expect, it } from "vitest";
import {
  directoryNoResults,
  directoryResults,
  documentTitle,
  isSiteMessage,
  passwordLength,
  retryIn,
  SITE_MESSAGE_TEXTS,
  siteMessages,
} from "./site-messages.ts";

// T030: mensagens de sistema do site em pt-BR e lista fechada (SC-003). Que o módulo fica sem
// Zod e liberado para o casco público é conferido no bundle do site (apps/web/test/bundle.test.ts).

describe("lista fechada de mensagens do site", () => {
  it("contém exatamente as chaves previstas (acrescentar uma exige atualizar este teste)", () => {
    expect(Object.keys(siteMessages).sort()).toEqual(
      [
        "skipToContent",
        "menu",
        "closeMenu",
        "mainNav",
        "loading",
        "backToHome",
        "notFoundTitle",
        "notFoundText",
        "offlineTitle",
        "offline",
        "tryAgain",
        "loadError",
        "loginRequiredTitle",
        "loginRequired",
        "loginRequiredAction",
        "sessionEnded",
        "login",
        "loginTitle",
        "logout",
        "username",
        "password",
        "showPassword",
        "hidePassword",
        "adminNotice",
        "invalidCredentials",
        "locked",
        "forgotPassword",
        "changePasswordTitle",
        "changePasswordNotice",
        "currentPassword",
        "newPassword",
        "confirmPassword",
        "passwordMismatch",
        "currentPasswordRequired",
        "passwordLengthOk",
        "savePassword",
        "passwordChanged",
        "newTab",
        "directorySearch",
        "directoryDepartments",
        "directorySystems",
        "directoryPhone",
        "directoryEmail",
        "directoryLocation",
        "directoryExtension",
        "directoryHours",
        "directoryManager",
        "directoryParent",
        "directoryDepartment",
        "directoryType",
        "directoryInternal",
        "directoryExternal",
        "directoryAccess",
        "directoryEmpty",
      ].sort(),
    );
  });

  it("traz os textos exigidos pela especificação", () => {
    expect(siteMessages.notFoundTitle).toBe("Página não encontrada");
    expect(siteMessages.offline).toBe("Sem conexão. Verifique a rede e tente de novo.");
    expect(siteMessages.loading).toBe("Carregando…");
    expect(siteMessages.newTab).toBe("(abre em nova aba)");
    expect(siteMessages.skipToContent).toBe("Pular para o conteúdo");
    expect(siteMessages.menu).toBe("Menu");
    expect(siteMessages.loginRequired).toMatch(/entrou/);
    expect(siteMessages.adminNotice).toMatch(/painel/);
  });

  it("é imutável", () => {
    expect(Object.isFrozen(siteMessages)).toBe(true);
    expect(Object.isFrozen(SITE_MESSAGE_TEXTS)).toBe(true);
    expect(() => {
      (siteMessages as Record<string, string>).menu = "x";
    }).toThrow();
  });

  it("textos não vazios, sem espaços nas pontas, sem repetição e sem inglês", () => {
    expect(SITE_MESSAGE_TEXTS).toHaveLength(Object.keys(siteMessages).length);
    expect(new Set(SITE_MESSAGE_TEXTS).size).toBe(SITE_MESSAGE_TEXTS.length);
    for (const t of SITE_MESSAGE_TEXTS) {
      expect(t.length, t).toBeGreaterThan(0);
      expect(t, t).toBe(t.trim());
      expect(t, t).not.toMatch(
        /\b(loading|not found|offline|login|logout|sign in|search|open|new tab|error|results?|password)\b/i,
      );
      // reticências tipográficas, nunca "..."
      expect(t, t).not.toContain("...");
    }
  });

  it("isSiteMessage reconhece só os textos da lista", () => {
    expect(isSiteMessage("Página não encontrada")).toBe(true);
    expect(isSiteMessage("  Carregando…  ")).toBe(true);
    expect(isSiteMessage("Prefeitura Municipal")).toBe(false);
    expect(isSiteMessage("Carregando...")).toBe(false);
    expect(isSiteMessage("")).toBe(false);
  });
});

describe("mensagens com valores", () => {
  it("quantidade de resultados do diretório, com plural e número pt-BR", () => {
    expect(directoryResults(0)).toBe("0 resultados");
    expect(directoryResults(1)).toBe("1 resultado");
    expect(directoryResults(2)).toBe("2 resultados");
    expect(directoryResults(1234)).toBe("1.234 resultados");
  });

  it("busca sem resultado", () => {
    expect(directoryNoResults("  saúde ")).toBe('Nada encontrado para "saúde"');
  });

  it("contagem do bloqueio", () => {
    expect(retryIn(1)).toBe("Tente novamente em 1 segundo.");
    expect(retryIn(0)).toBe("Tente novamente em 0 segundos.");
    expect(retryIn(59.2)).toBe("Tente novamente em 1 minuto.");
    expect(retryIn(65)).toBe("Tente novamente em 1 minuto e 5 segundos.");
    expect(retryIn(900)).toBe("Tente novamente em 15 minutos.");
    expect(retryIn(-3)).toBe("Tente novamente em 0 segundos.");
  });

  it("indicador da política de senha", () => {
    expect(passwordLength(3, 12)).toBe("3 de 12 caracteres.");
  });

  it("título da aba", () => {
    expect(documentTitle("Serviços", "Nexhub")).toBe("Serviços — Nexhub");
    expect(documentTitle("  ", "Nexhub")).toBe("Nexhub");
    expect(documentTitle(null, "Nexhub")).toBe("Nexhub");
  });
});
