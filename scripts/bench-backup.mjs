#!/usr/bin/env node
// Medição do SC-006 (T096): backup e restauração de uma base com N MB de uploads fictícios devem
// terminar em menos de 5 minutos cada. Usa o mesmo formato .nxbk do servidor (cifra, assina,
// extrai e confere o manifesto), sobre uma pasta temporária.
//
//   node scripts/bench-backup.mjs [--mb=1024] [--keep]
//
// O tempo da derivação da senha (scrypt) entra na restauração, como no painel.

import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const arg = (name, def) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? def;
const totalMb = Number(arg("mb", "1024"));
const keep = process.argv.includes("--keep");
const LIMIT_S = 300;

const { generateKeyring, signingKeyFromSeed } = await import(
  "../apps/server/src/core/crypto/backup-keyring.ts"
);
const { writeBackup, readBackupHeader, unlockBackup, extractBackup, signatureStatus } = await import(
  "../apps/server/src/modules/backup/format.ts"
);

const root = mkdtempSync(join(tmpdir(), "nexhub-bench-"));
const password = "senha-do-benchmark-longa-1";
const seconds = (t) => ((performance.now() - t) / 1000).toFixed(1);

try {
  console.log(`Gerando ${totalMb} MB de uploads fictícios em ${root}…`);
  const uploads = join(root, "uploads");
  const db = join(root, "db");
  mkdirSync(db, { recursive: true });
  writeFileSync(join(db, "app.sqlite"), randomBytes(8 * 1024 * 1024));
  // mistura de tamanhos típica de um portal interno: muitas imagens médias e alguns PDFs grandes
  let written = 0;
  let n = 0;
  const target = totalMb * 1024 * 1024;
  const chunk = randomBytes(8 * 1024 * 1024);
  while (written < target) {
    const size = n % 25 === 0 ? 20 * 1024 * 1024 : 400 * 1024 + ((n * 7919) % (2 * 1024 * 1024));
    const dir = join(uploads, String(2020 + (n % 7)), String((n % 12) + 1).padStart(2, "0"));
    mkdirSync(dir, { recursive: true });
    const parts = [];
    for (let left = Math.min(size, target - written); left > 0; left -= chunk.length) {
      parts.push(chunk.subarray(0, Math.min(left, chunk.length)));
    }
    writeFileSync(join(dir, `arquivo-${n}.bin`), Buffer.concat(parts));
    written += Math.min(size, target - written);
    n += 1;
  }
  console.log(`${n} arquivos, ${(written / 1024 ** 2).toFixed(0)} MB.`);

  const keyring = await generateKeyring(password);
  const signingKey = signingKeyFromSeed(randomBytes(32).toString("base64url"));
  const file = join(root, "bench.nxbk");

  let t = performance.now();
  await writeBackup({
    target: file,
    header: {
      appVersion: "bench",
      createdAt: new Date().toISOString(),
      snapshotAt: new Date().toISOString(),
      originKind: "manual",
      schemaVersions: { system: 1 },
      paths: ["db", "uploads"],
    },
    keyring,
    signingKey,
    sources: [
      { archivePath: "db", absolute: db },
      { archivePath: "uploads", absolute: uploads },
    ],
  });
  const backupS = seconds(t);
  console.log(`Backup:      ${backupS} s (${(statSync(file).size / 1024 ** 2).toFixed(0)} MB cifrados)`);

  t = performance.now();
  const opened = readBackupHeader(file);
  const signature = await signatureStatus(opened, signingKey.publicRaw);
  const keys = await unlockBackup(opened, keyring, password);
  const result = await extractBackup(opened, keys, join(root, "staging"));
  const restoreS = seconds(t);
  console.log(`Restauração: ${restoreS} s (${result.files} arquivos, assinatura ${signature})`);

  const ok = Number(backupS) < LIMIT_S && Number(restoreS) < LIMIT_S;
  console.log(
    ok ? `SC-006 atendido (limite ${LIMIT_S} s cada).` : `SC-006 NÃO atendido (limite ${LIMIT_S} s cada).`,
  );
  process.exitCode = ok ? 0 : 1;
} finally {
  if (!keep) rmSync(root, { recursive: true, force: true });
}
