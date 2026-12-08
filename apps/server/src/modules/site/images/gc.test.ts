import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../../../../test/helpers/app.ts";
import type { AuditEvent } from "../../../core/modules/types.ts";
import { siteInternals } from "../index.ts";
import type { RefTarget } from "../repo.ts";
import { IMAGE_GC_JOB_ID, IMAGE_UNUSED_DAYS, ORPHAN_FILE_MIN_AGE_MS, runImagesGc } from "./gc.ts";
import { IMAGE_DIR } from "./store.ts";

/**
 * T061: job `site.images.gc` com relógio falso (data-model.md `site_images.unused_since` e "Backup
 * e restauração"; Constituição V). `unused_since` acompanha `site_refs` (rascunho, histórico,
 * seção salva, modelo, cabeçalho e `style.bg.image`); a exclusão só vem depois de 30 dias, com linha
 * e arquivo juntos; arquivos sem linha saem depois de 1 h; nada disso muda depois de uma restauração.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
const DOC = JSON.stringify({ format: 1, scope: "page", types: {}, nodes: [] });

let shaSeq = 0;

interface Setup {
  t: TestApp;
  dir: string;
  events: AuditEvent[];
  gc(): ReturnType<typeof runImagesGc>;
  /** Linha + arquivo; devolve id, nome e caminho. */
  image(): { id: number; sha256: string; file: string };
  unusedSince(id: number): string | null | undefined;
  /** Arquivo com `mtime` relativo ao relógio falso. */
  touch(name: string, ageMs: number): string;
}

async function setup(): Promise<Setup> {
  const t = await createTestApp();
  const dir = join(t.config.dataDir, IMAGE_DIR);
  mkdirSync(dir, { recursive: true });
  const events: AuditEvent[] = [];
  const touch = (name: string, ageMs: number) => {
    const file = join(dir, name);
    if (!existsSync(file)) writeFileSync(file, "x");
    const when = new Date(t.clock.now().getTime() - ageMs);
    utimesSync(file, when, when);
    return file;
  };
  return {
    t,
    dir,
    events,
    gc: () =>
      runImagesGc({
        db: () => t.db.get(),
        dataDir: t.config.dataDir,
        clock: t.clock.now,
        audit: { record: (e) => events.push(e) },
        logger: t.ctx.logger,
      }),
    image() {
      shaSeq += 1;
      const sha256 = shaSeq.toString(16).padStart(64, "0");
      const id = Number(
        t.db
          .get()
          .prepare(
            `INSERT INTO site_images (sha256, mime, ext, bytes, width, height, version, uploaded_by, uploaded_at)
             VALUES (?, 'image/png', 'png', 1, 10, 10, 1, NULL, ?)`,
          )
          .run(sha256, t.clock.now().toISOString()).lastInsertRowid,
      );
      return { id, sha256, file: touch(`${sha256}.png`, 0) };
    },
    unusedSince(id) {
      const row = t.db.get().prepare("SELECT unused_since FROM site_images WHERE id = ?").get(id) as
        | { unused_since: string | null }
        | undefined;
      return row?.unused_since;
    },
    touch,
  };
}

const img = (id: number): RefTarget => ({ kind: "image", id });

/** Documento de página com a imagem só como fundo de nó (`style.bg.image`). */
function bgDoc(imageId: number) {
  return {
    format: 1,
    scope: "page",
    types: { Text: 1 },
    nodes: [
      {
        id: "txtgc0001ab",
        type: "Text",
        props: { content: { v: 1, blocks: [{ t: "p", c: [{ t: "text", text: "x" }] }] } },
        style: { bg: { image: { imageId, fit: "cover", position: "top" } } },
      },
    ],
  };
}

describe("site.images.gc: unused_since acompanha site_refs", () => {
  it("marca ao perder a última referência e limpa quando volta a ser usada (rascunho de página)", async () => {
    const s = await setup();
    const { repo } = siteInternals(s.t.ctx);
    const a = s.image();
    const pageId = repo.insertPage(
      {
        slug: "gc-a",
        ownerId: null,
        areaId: null,
        title: "A",
        loginOnly: false,
        doc: DOC,
        createdFromTemplate: null,
      },
      null,
      s.t.clock.now().toISOString(),
      [img(a.id)],
    );
    expect(s.gc()).toMatchObject({ marked: 0, cleared: 0, deleted: 0 });
    expect(s.unusedSince(a.id)).toBeNull();

    // perde a referência: marcada com o instante da passada
    expect(repo.updatePageDraft(pageId, 1, { title: "A", loginOnly: false, doc: DOC }, null, "x", [])).toBe(
      true,
    );
    const t0 = s.t.clock.now().toISOString();
    expect(s.gc().marked).toBe(1);
    expect(s.unusedSince(a.id)).toBe(t0);

    // passadas seguintes não reiniciam a contagem
    s.t.clock.advance(5 * DAY);
    s.gc();
    expect(s.unusedSince(a.id)).toBe(t0);

    // volta a ser usada: limpa
    expect(
      repo.updatePageDraft(pageId, 2, { title: "A", loginOnly: false, doc: DOC }, null, "x", [img(a.id)]),
    ).toBe(true);
    expect(s.gc()).toMatchObject({ cleared: 1, marked: 0 });
    expect(s.unusedSince(a.id)).toBeNull();
  });

  it("histórico, seção salva, modelo, cabeçalho e style.bg.image contam como uso", async () => {
    const s = await setup();
    const { repo, content } = siteInternals(s.t.ctx);
    const now = () => s.t.clock.now().toISOString();
    const [hist, section, template, header, bg, none] = [
      s.image(),
      s.image(),
      s.image(),
      s.image(),
      s.image(),
      s.image(),
    ];

    // histórico: a versão 1 usa a imagem; a versão 2 e o rascunho não
    const pageId = repo.insertPage(
      {
        slug: "gc-h",
        ownerId: null,
        areaId: null,
        title: "H",
        loginOnly: false,
        doc: DOC,
        createdFromTemplate: null,
      },
      null,
      now(),
      [img(hist!.id)],
    );
    expect(repo.publishPage(pageId, { version: 1, draftRev: 1 }, null, now(), [img(hist!.id)])).toMatchObject(
      {
        ok: true,
      },
    );
    const p = repo.page(pageId)!;
    expect(
      repo.updatePageDraft(pageId, p.version, { title: "H", loginOnly: false, doc: DOC }, null, now(), []),
    ).toBe(true);
    const p2 = repo.page(pageId)!;
    expect(
      repo.publishPage(pageId, { version: p2.version, draftRev: p2.draft_rev }, null, now(), []),
    ).toMatchObject({
      ok: true,
    });

    repo.insertSection({ name: "S", description: null, ownerId: null, shared: true, doc: DOC }, null, now(), [
      img(section!.id),
    ]);
    repo.insertTemplate({ name: "Modelo GC", description: null, doc: DOC, position: 99 }, null, now(), [
      img(template!.id),
    ]);
    repo.replaceRefs({ kind: "global_draft", key: "header" }, [img(header!.id)]);

    // fundo de nó: a referência sai do documento pelo mesmo cálculo das gravações
    const refs = content.refsFor({ kind: "page_draft", id: 0 }, bgDoc(bg!.id) as never).targets;
    expect(refs).toEqual([img(bg!.id)]);
    repo.insertPage(
      {
        slug: "gc-bg",
        ownerId: null,
        areaId: null,
        title: "BG",
        loginOnly: false,
        doc: DOC,
        createdFromTemplate: null,
      },
      null,
      now(),
      refs,
    );

    expect(s.gc().marked).toBe(1);
    for (const used of [hist, section, template, header, bg]) expect(s.unusedSince(used!.id)).toBeNull();
    expect(s.unusedSince(none!.id)).toBe(now());
  });
});

describe("site.images.gc: exclusão depois de 30 dias", () => {
  it("apaga linha e arquivo juntos só com mais de 30 dias sem uso, auditando como sistema", async () => {
    const s = await setup();
    expect(IMAGE_UNUSED_DAYS).toBe(30);
    const a = s.image();
    s.gc();
    const marked = s.unusedSince(a.id);
    expect(marked).toBe(s.t.clock.now().toISOString());

    s.t.clock.advance(29 * DAY);
    expect(s.gc().deleted).toBe(0);
    s.t.clock.advance(DAY); // exatamente 30 dias: ainda não ("mais de 30 dias")
    expect(s.gc().deleted).toBe(0);
    expect(existsSync(a.file)).toBe(true);
    expect(s.events).toEqual([]);

    s.t.clock.advance(1);
    expect(s.gc().deleted).toBe(1);
    expect(s.unusedSince(a.id)).toBeUndefined();
    expect(existsSync(a.file)).toBe(false);
    expect(s.events).toEqual([
      {
        userId: null,
        username: "sistema",
        action: "site.image.delete",
        resource: "site.pages",
        itemId: String(a.id),
        outcome: "success",
        summary: { sha256: a.sha256, motivo: "sem_uso" },
      },
    ]);
    // nada mais a fazer
    expect(s.gc()).toEqual({ marked: 0, cleared: 0, deleted: 0, orphanFiles: 0 });
  });

  it("usada de novo antes do prazo: a contagem recomeça do zero", async () => {
    const s = await setup();
    const { repo } = siteInternals(s.t.ctx);
    const a = s.image();
    s.gc();
    s.t.clock.advance(20 * DAY);
    repo.replaceRefs({ kind: "global_draft", key: "footer" }, [img(a.id)]);
    s.gc();
    expect(s.unusedSince(a.id)).toBeNull();
    repo.replaceRefs({ kind: "global_draft", key: "footer" }, []);
    s.gc();
    const second = s.t.clock.now().toISOString();
    s.t.clock.advance(15 * DAY); // 35 dias desde a primeira marca, 15 desde a segunda
    expect(s.gc().deleted).toBe(0);
    expect(s.unusedSince(a.id)).toBe(second);
  });

  it("imagem referenciada nunca é apagada, mesmo com unused_since antigo gravado", async () => {
    const s = await setup();
    const { repo } = siteInternals(s.t.ctx);
    const a = s.image();
    const old = new Date(s.t.clock.now().getTime() - 90 * DAY).toISOString();
    s.t.db.get().prepare("UPDATE site_images SET unused_since = ? WHERE id = ?").run(old, a.id);
    repo.replaceRefs({ kind: "global_draft", key: "header" }, [img(a.id)]);
    expect(s.gc()).toMatchObject({ deleted: 0, cleared: 1 });
    expect(existsSync(a.file)).toBe(true);
  });
});

describe("site.images.gc: arquivos sem linha", () => {
  it("apaga arquivo sem linha com mais de 1 h e mantém o mais novo e os que têm linha", async () => {
    const s = await setup();
    const { repo } = siteInternals(s.t.ctx);
    expect(ORPHAN_FILE_MIN_AGE_MS).toBe(HOUR);
    const kept = s.image();
    repo.replaceRefs({ kind: "global_draft", key: "header" }, [img(kept.id)]);
    s.touch(`${kept.sha256}.png`, 400 * DAY); // antigo, mas com linha
    const oldOrphan = s.touch(`${"f".repeat(64)}.png`, HOUR + 1000);
    const newOrphan = s.touch(`${"e".repeat(64)}.webp`, HOUR - 1000);
    const wrongExt = s.touch(`${kept.sha256}.jpg`, 2 * HOUR); // mesmo SHA, outra extensão: sem linha
    const stray = s.touch("nota.txt", 2 * HOUR);
    mkdirSync(join(s.dir, "pasta"));

    expect(s.gc().orphanFiles).toBe(3);
    expect(existsSync(oldOrphan)).toBe(false);
    expect(existsSync(wrongExt)).toBe(false);
    expect(existsSync(stray)).toBe(false);
    expect(existsSync(newOrphan)).toBe(true);
    expect(existsSync(kept.file)).toBe(true);
    expect(existsSync(join(s.dir, "pasta"))).toBe(true);
    // arquivos sem linha não são imagens do banco: nenhum evento de exclusão
    expect(s.events).toEqual([]);

    s.t.clock.advance(2 * HOUR);
    expect(s.gc().orphanFiles).toBe(1);
    expect(existsSync(newOrphan)).toBe(false);
  });
});

describe("site.images.gc: depois de uma restauração de backup", () => {
  it("sem a pasta uploads/site (backup da 001): roda sem erro", async () => {
    const s = await setup();
    rmSync(s.dir, { recursive: true, force: true });
    expect(s.gc()).toEqual({ marked: 0, cleared: 0, deleted: 0, orphanFiles: 0 });
  });

  it("banco e arquivos restaurados: mantém o prazo restaurado e remove só o que ficou sem linha", async () => {
    const s = await setup();
    const { repo } = siteInternals(s.t.ctx);
    // estado restaurado: arquivos com o mtime do backup (antigo) e linhas do snapshot
    const used = s.image();
    repo.replaceRefs({ kind: "global_draft", key: "header" }, [img(used.id)]);
    const expired = s.image();
    const recent = s.image();
    const at = (days: number) => new Date(s.t.clock.now().getTime() - days * DAY).toISOString();
    s.t.db.get().prepare("UPDATE site_images SET unused_since = ? WHERE id = ?").run(at(31), expired.id);
    s.t.db.get().prepare("UPDATE site_images SET unused_since = ? WHERE id = ?").run(at(10), recent.id);
    for (const f of [used, expired, recent]) s.touch(`${f.sha256}.png`, 40 * DAY);
    // imagem enviada depois do backup: o arquivo ficou (pasta trocada inteira só no backup novo),
    // mas a linha não existe no banco restaurado
    const afterBackup = s.touch(`${"c".repeat(64)}.png`, 3 * HOUR);

    // o job roda normalmente pelo agendador (definição registrada pelo módulo)
    const job = s.t.core.jobs.find((j) => j.id === IMAGE_GC_JOB_ID);
    expect(job).toBeDefined();
    await job!.run(new AbortController().signal);

    expect(existsSync(used.file)).toBe(true);
    expect(existsSync(recent.file)).toBe(true);
    expect(s.unusedSince(recent.id)).toBe(at(10));
    expect(existsSync(expired.file)).toBe(false);
    expect(s.unusedSince(expired.id)).toBeUndefined();
    expect(existsSync(afterBackup)).toBe(false);
    // pelo job real, a exclusão vai para a auditoria como sistema, um evento por imagem
    const rows = s.t.db
      .get()
      .prepare(
        "SELECT user_id, username, item_id, summary FROM audit_events WHERE action = 'site.image.delete'",
      )
      .all() as Array<{ user_id: number | null; username: string; item_id: string; summary: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: null, username: "sistema", item_id: String(expired.id) });
    expect(JSON.parse(rows[0]!.summary)).toEqual({ sha256: expired.sha256, motivo: "sem_uso" });
  });
});
