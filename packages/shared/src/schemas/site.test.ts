import { describe, expect, it } from "vitest";
import { THEME_SEED } from "../site/theme.ts";
import { ERROR_REASONS, errorReasonSchema } from "./common.ts";
import {
  docBodySchema,
  imagePatchSchema,
  pageCreateSchema,
  pageDraftSchema,
  pageListQuerySchema,
  pagePublishSchema,
  pageReturnSchema,
  previewSchema,
  sectionCreateSchema,
  sectionPatchSchema,
  templateCreateSchema,
  templatePatchSchema,
  themeCheckSchema,
  versionQuerySchema,
} from "./site.ts";

const doc = { format: 1, scope: "page", types: {}, nodes: [] };

describe("esquemas das rotas do site", () => {
  it("criação de página: título 1–120 e endereço no formato do slug.ts", () => {
    expect(pageCreateSchema.parse({ title: "  Serviços  ", slug: "servicos" })).toEqual({
      title: "Serviços",
      slug: "servicos",
    });
    expect(pageCreateSchema.safeParse({ title: "", slug: "servicos" }).success).toBe(false);
    expect(pageCreateSchema.safeParse({ title: "x".repeat(121), slug: "servicos" }).success).toBe(false);
    for (const bad of ["a", "-a", "a-", "a--b", "Servicos", "serviços", "a".repeat(61)]) {
      expect(pageCreateSchema.safeParse({ title: "T", slug: bad }).success, bad).toBe(false);
    }
    // Palavra reservada passa no esquema: o serviço responde `slug_reserved`.
    expect(pageCreateSchema.safeParse({ title: "T", slug: "admin" }).success).toBe(true);
    expect(pageCreateSchema.safeParse({ title: "T", slug: "ab", extra: 1 }).success).toBe(false);
  });

  it("rascunho: loginOnly obrigatório, autosave e themeVersionId opcionais", () => {
    const ok = pageDraftSchema.parse({
      title: "T",
      loginOnly: false,
      doc,
      version: 1,
      autosave: true,
      themeVersionId: 3,
    });
    expect(ok.doc).toBe(doc);
    expect(pageDraftSchema.safeParse({ title: "T", doc, version: 1 }).success).toBe(false);
    expect(pageDraftSchema.safeParse({ title: "T", loginOnly: false, version: 1 }).success).toBe(false);
    expect(pageDraftSchema.safeParse({ title: "T", loginOnly: false, doc: [], version: 1 }).success).toBe(
      false,
    );
    expect(
      pageDraftSchema.safeParse({ title: "T", loginOnly: false, doc, version: 1, areaId: null }).success,
    ).toBe(true);
  });

  it("o documento é repassado sem cópia (chave __proto__ não troca protótipo)", () => {
    const hostile = JSON.parse('{"__proto__":{"polluted":true},"nodes":[]}');
    const out = docBodySchema.parse(hostile);
    expect(out).toBe(hostile);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("publicação exige draftRev; devolução exige comentário 1–500", () => {
    expect(pagePublishSchema.safeParse({ version: 2 }).success).toBe(false);
    expect(pagePublishSchema.parse({ version: 2, draftRev: 5 })).toEqual({ version: 2, draftRev: 5 });
    expect(pageReturnSchema.safeParse({ comment: "   ", version: 1 }).success).toBe(false);
    expect(pageReturnSchema.safeParse({ comment: "x".repeat(501), version: 1 }).success).toBe(false);
    expect(pageReturnSchema.safeParse({ comment: "Ajuste o título", version: 1 }).success).toBe(true);
  });

  it("lista de páginas: filtros fechados", () => {
    expect(pageListQuerySchema.parse({ status: "changed", review: "pending", areaId: "2" })).toMatchObject({
      status: "changed",
      review: "pending",
      areaId: 2,
      page: 1,
    });
    expect(pageListQuerySchema.safeParse({ status: "x" }).success).toBe(false);
  });

  it("pré-visualização: alvo e globais fechados, `as` padrão anônimo", () => {
    expect(previewSchema.parse({ target: "page", doc, globals: "live" }).as).toBe("anonymous");
    expect(previewSchema.safeParse({ target: "nav", doc, globals: "live" }).success).toBe(false);
    expect(previewSchema.safeParse({ target: "page", doc, globals: "x" }).success).toBe(false);
  });

  it("seções e modelos: nome 1–80, descrição até 300 (vazia vira null), posição inteira", () => {
    expect(sectionCreateSchema.parse({ name: "Topo", description: "  ", doc }).description).toBeNull();
    expect(sectionCreateSchema.safeParse({ name: "x".repeat(81), doc }).success).toBe(false);
    expect(sectionCreateSchema.safeParse({ name: "Topo", description: "x".repeat(301), doc }).success).toBe(
      false,
    );
    expect(sectionPatchSchema.safeParse({ shared: true }).success).toBe(false);
    expect(sectionPatchSchema.safeParse({ shared: true, version: 1 }).success).toBe(true);
    expect(templateCreateSchema.safeParse({ name: "Institucional", doc }).success).toBe(true);
    expect(templatePatchSchema.safeParse({ position: 1.5, version: 1 }).success).toBe(false);
    expect(templatePatchSchema.safeParse({ position: 3, version: 1 }).success).toBe(true);
  });

  it("imagem: texto alternativo padrão até 300", () => {
    expect(imagePatchSchema.parse({ altDefault: "", version: 1 }).altDefault).toBeNull();
    expect(imagePatchSchema.safeParse({ altDefault: "x".repeat(301), version: 1 }).success).toBe(false);
    expect(imagePatchSchema.safeParse({ version: 1 }).success).toBe(false);
  });

  it("verificação do tema usa o esquema do ThemeDoc", () => {
    expect(themeCheckSchema.safeParse({ doc: THEME_SEED }).success).toBe(true);
    expect(themeCheckSchema.safeParse({ doc: { ...THEME_SEED, v: 2 } }).success).toBe(false);
  });

  it("os `reason` novos da 002 estão no enum fechado", () => {
    // Tabela completa de contracts/api.md, "`reason` novos" (mais o `must_change_password` da 001,
    // que a tabela reaproveita nas rotas públicas).
    const novos = [
      "slug_taken",
      "slug_reserved",
      "slug_locked",
      "is_home",
      "home_login_only",
      "rev_mismatch",
      "review_state",
      "content_invalid",
      "content_limits",
      "contrast_insufficient",
      "contrast_image_overlay",
      "section_root",
      "limit_reached",
      "unsupported_type",
      "image_dimensions",
      "image_animated",
      "image_corrupt",
      "image_in_use",
      "login_required",
      "csrf",
      "site_login_disabled",
      "must_change_password",
      "category_in_use",
      "category_kind",
      "department_cycle",
      "acronym_taken",
      "name_taken",
      "csv_invalid",
      "csv_too_large",
      "plan_changed",
      "order_mismatch",
      "template_not_found",
    ];
    for (const r of novos) {
      expect(errorReasonSchema.safeParse(r).success, r).toBe(true);
    }
    // Os da 001 continuam.
    for (const r of ["version_mismatch", "last_admin", "password_policy", "busy"]) {
      expect(errorReasonSchema.safeParse(r).success, r).toBe(true);
    }
    // Sem repetidos, e o enum continua fechado (`format` é só da resposta de slug-available;
    // `globals_live_only` é aviso, não `reason`).
    expect(new Set(ERROR_REASONS).size).toBe(ERROR_REASONS.length);
    expect(errorReasonSchema.safeParse("format").success).toBe(false);
    expect(errorReasonSchema.safeParse("globals_live_only").success).toBe(false);
  });

  it("limites de borda: rev e version ≥ 1, `as` login, documento que não é objeto", () => {
    expect(pagePublishSchema.safeParse({ version: 1, draftRev: 0 }).success).toBe(false);
    expect(pagePublishSchema.safeParse({ version: 0, draftRev: 1 }).success).toBe(false);
    expect(pagePublishSchema.safeParse({ version: 1, draftRev: 1, extra: true }).success).toBe(false);
    expect(previewSchema.parse({ target: "theme", doc: THEME_SEED, globals: "draft", as: "login" }).as).toBe(
      "login",
    );
    for (const bad of [null, "texto", 1, []]) {
      expect(sectionCreateSchema.safeParse({ name: "Topo", doc: bad }).success).toBe(false);
    }
    expect(pageCreateSchema.parse({ title: "T", slug: "  servicos  " }).slug).toBe("servicos");
    expect(pageReturnSchema.safeParse({ comment: "x".repeat(500), version: 1 }).success).toBe(true);
    expect(templateCreateSchema.safeParse({ name: "x".repeat(81), doc }).success).toBe(false);
    expect(templatePatchSchema.safeParse({ position: -1, version: 1 }).success).toBe(false);
    expect(versionQuerySchema.parse({ version: "4" })).toEqual({ version: 4 });
    expect(versionQuerySchema.safeParse({ version: "0" }).success).toBe(false);
  });
});
