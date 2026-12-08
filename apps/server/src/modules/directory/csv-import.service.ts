import type { DirectoryCsvKind, DirectoryImportPreview, DirectoryImportResult } from "@nexhub/shared";
import type { CoreContext, SessionInfo } from "../../core/modules/types.ts";
import { readCurrentDirectory } from "./csv-current-directory.ts";
import { decodeCsvText } from "./csv-decoding.ts";
import { planChangedError } from "./csv-import-errors.ts";
import { buildDirectoryImportPlan, type DirectoryImportPlan } from "./csv-import-plan.ts";
import { type CsvImportRow, parseImportRows } from "./csv-import-row.ts";
import { createDirectoryImportWriter } from "./csv-import-writer.ts";
import { hashDirectoryImportPlan } from "./csv-plan-hash.ts";
import { readDirectoryCsvSheet } from "./csv-sheet.ts";
import type { DirectoryItemStore } from "./item-store.ts";
import type { DirectoryRepo } from "./repo.ts";

/** Quem importa: a permissão depende do plano, então a sessão chega até o serviço. */
export interface DirectoryImportActor {
  session: SessionInfo;
  ip?: string | undefined;
}

const parseImportFile = (kind: DirectoryCsvKind, bytes: Uint8Array): CsvImportRow[] =>
  parseImportRows(kind, readDirectoryCsvSheet(kind, decodeCsvText(bytes)));

function countActions({ items }: DirectoryImportPlan) {
  const count = (wanted: string): number => items.filter(({ action }) => action === wanted).length;
  return { create: count("create"), update: count("update"), unchanged: count("unchanged") };
}

function toImportPreview(plan: DirectoryImportPlan): DirectoryImportPreview {
  const { items, rejected, newCategories } = plan;
  return {
    totals: { rows: items.length + rejected.length, ...countActions(plan), rejected: rejected.length },
    categoriesToCreate: newCategories.map(({ name }) => name),
    items: items.map(({ line, action, key, changes }) => ({
      line,
      action,
      key,
      ...(action === "update" ? { changes } : {}),
    })),
    rejected,
    planHash: hashDirectoryImportPlan(plan),
  };
}

function toImportResult(plan: DirectoryImportPlan): DirectoryImportResult {
  const { create, update } = countActions(plan);
  return {
    created: create,
    updated: update,
    rejected: plan.rejected.length,
    categoriesCreated: plan.newCategories.length,
  };
}

/**
 * Importação do diretório em CSV (FR-027a; contracts/csv-diretorio.md), sem estado no servidor: a
 * confirmação recebe o arquivo de novo, refaz o plano e só grava se ele for o da pré-visualização.
 */
export function createDirectoryCsvImportService(
  repo: DirectoryRepo,
  store: DirectoryItemStore,
  authz: Pick<CoreContext["authz"], "check">,
) {
  const writer = createDirectoryImportWriter(repo, store);

  const planImport = (kind: DirectoryCsvKind, rows: readonly CsvImportRow[]): DirectoryImportPlan =>
    buildDirectoryImportPlan(kind, rows, readCurrentDirectory(repo, kind));

  /** Regra 10: a recusa é auditada pelo `authz.check`, com a ação que faltou. */
  async function requirePlanPermissions(
    { session, ip }: DirectoryImportActor,
    plan: DirectoryImportPlan,
  ): Promise<void> {
    const { create, update } = countActions(plan);
    const needsCreate = create > 0 || plan.newCategories.length > 0;
    if (needsCreate) await authz.check(session, "directory.entries", "create", ip);
    if (update > 0) await authz.check(session, "directory.entries", "edit", ip);
  }

  function requireSamePlan(plan: DirectoryImportPlan, planHash: string): void {
    if (hashDirectoryImportPlan(plan) !== planHash) throw planChangedError();
  }

  return {
    async previewImport(
      actor: DirectoryImportActor,
      kind: DirectoryCsvKind,
      bytes: Uint8Array,
    ): Promise<DirectoryImportPreview> {
      const plan = planImport(kind, parseImportFile(kind, bytes));
      await requirePlanPermissions(actor, plan);
      return toImportPreview(plan);
    },

    async commitImport(
      actor: DirectoryImportActor,
      kind: DirectoryCsvKind,
      bytes: Uint8Array,
      planHash: string,
    ): Promise<DirectoryImportResult> {
      const rows = parseImportFile(kind, bytes);
      const authorizedPlan = planImport(kind, rows);
      await requirePlanPermissions(actor, authorizedPlan);
      requireSamePlan(authorizedPlan, planHash);

      return store.inTransaction(() => {
        // o diretório pode ter mudado durante a conferência da permissão
        const plan = planImport(kind, rows);
        requireSamePlan(plan, planHash);
        writer.writeImportPlan(plan);
        const result = toImportResult(plan);
        store.audit({ user: actor.session.user, ip: actor.ip }, "import", null, {
          tipo: kind,
          criados: result.created,
          atualizados: result.updated,
          recusados: result.rejected,
          categoriasCriadas: result.categoriesCreated,
        });
        return result;
      });
    },
  };
}
