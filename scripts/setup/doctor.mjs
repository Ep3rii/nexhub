// `doctor` (T052): diagnóstico só de leitura. Devolve `true` se nada falhou (avisos não falham).

import { existsSync, lstatSync, readdirSync, statfsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { readEnvFile } from "./env-file.mjs";
import { checkTls } from "./server-call.mjs";
import { linuxUserExists, serviceState } from "./service.mjs";
import {
  IS_WINDOWS,
  installRoot,
  MIN_NODE_MAJOR,
  nodeMajor,
  out,
  portFree,
  run,
  SERVICE_USER,
  SetupError,
  serviceUnreadablePaths,
} from "./util.mjs";

const GiB = 1024 ** 3;
const CERT_WARN_DAYS = 30;

/** O nome do host casa com algum nome do certificado (inclui curinga de um nível). */
export function hostMatches(host, names) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return names.some((n) => {
    const name = n.toLowerCase();
    if (name === h) return true;
    if (name.startsWith("*.")) {
      const rest = name.slice(1);
      return h.endsWith(rest) && !h.slice(0, -rest.length).includes(".") && h.length > rest.length;
    }
    return false;
  });
}

function* walk(dir) {
  yield dir;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(p);
    else yield p;
  }
}

function windowsSids(path) {
  const script =
    "(Get-Acl -LiteralPath $env:NEXHUB_DOCTOR_PATH).Access | ForEach-Object { try { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $_.IdentityReference.Value } }";
  // sem o PSModulePath herdado: vindo do PowerShell 7, ele impede o Windows PowerShell de
  // carregar o módulo do Get-Acl
  const { PSModulePath: _ignored, ...env } = process.env;
  const r = run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...env, NEXHUB_DOCTOR_PATH: path },
  });
  if (r.status !== 0) return { error: (r.stderr || r.stdout).trim().split(/\r?\n/)[0] ?? "" };
  return {
    sids: r.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

/** `GET /api/v1/health` local; `null` se não for a intranet respondendo. */
async function probeHealth(env, port) {
  const scheme = env.NEXHUB_TRANSPORT === "https" ? "https" : "http";
  const { request } = await import(`node:${scheme}`);
  return new Promise((done) => {
    const req = request(
      // certificado conferido à parte (nome/validade); aqui só interessa quem responde
      { host: "127.0.0.1", port, path: "/api/v1/health", timeout: 3000, rejectUnauthorized: false },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => {
          body += c;
        });
        res.on("end", () => {
          try {
            const j = JSON.parse(body);
            done(typeof j.status === "string" && "db" in j ? j : null);
          } catch {
            done(null);
          }
        });
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => done(null));
    req.end();
  });
}

/** SIDs aceitos em data/ e no .env: LocalService, Administradores e SYSTEM. */
const ALLOWED_SIDS = new Set(["S-1-5-19", "S-1-5-32-544", "S-1-5-18"]);

export async function doctor(_flags) {
  const root = installRoot();
  let failures = 0;
  const fail = (s) => {
    failures++;
    out.fail(s);
  };
  out.title("Nexhub — diagnóstico");

  // Node
  if (nodeMajor() >= MIN_NODE_MAJOR) out.ok(`Node ${process.versions.node}.`);
  else fail(`Node ${process.versions.node}: é preciso o ${MIN_NODE_MAJOR} ou mais novo.`);

  // .env e configuração (validada pelo próprio servidor)
  const envFile = join(root, ".env");
  const env = readEnvFile(envFile);
  if (!env) {
    fail(`${envFile} não encontrado. Rode "node setup.mjs install".`);
    return false;
  }
  let tls = null;
  try {
    tls = checkTls({ envFile, root });
    out.ok(`Configuração válida (transporte ${tls.transport}).`);
  } catch (err) {
    fail(err instanceof SetupError ? err.message : String(err));
  }

  // certificado: validade e nome
  if (tls?.transport === "https") {
    const days = Math.floor((Date.parse(tls.validTo) - Date.now()) / 86_400_000);
    if (days < CERT_WARN_DAYS) out.warn(`Certificado vence em ${days} dia(s) (${tls.validTo.slice(0, 10)}).`);
    else out.ok(`Certificado válido até ${tls.validTo.slice(0, 10)}.`);
    const host = new URL(env.NEXHUB_PUBLIC_ORIGIN).hostname;
    if (hostMatches(host, tls.names)) out.ok(`Certificado cobre "${host}".`);
    else
      fail(
        `Certificado não cobre "${host}" (nomes: ${tls.names.join(", ") || "nenhum"}). Os navegadores vão recusar.`,
      );
  }

  for (const p of serviceUnreadablePaths(root)) {
    fail(
      `A conta do serviço (LocalService) não consegue ler ${p}. Mova para fora de ${String.raw`C:\Users`}.`,
    );
  }

  // serviço e porta
  const state = serviceState(root);
  const port = Number(env.NEXHUB_PORT || 8020);
  const label = { running: "em execução", stopped: "parado", absent: "não instalado" }[state];
  if (state === "running") out.ok(`Serviço ${label}.`);
  else out.warn(`Serviço ${label}.`);
  const free = await portFree(port);
  const health = free ? null : await probeHealth(env, port);
  if (health) {
    const where = state === "running" ? "pelo serviço" : "pela intranet, fora do serviço";
    const report = `banco ${health.db}, disco ${health.disk}`;
    if (health.status === "ok") out.ok(`Porta ${port} atendida ${where} (${report}).`);
    else out.warn(`Porta ${port} atendida ${where}, com alerta: ${report}.`);
  } else if (state === "running") {
    fail(
      free
        ? `O serviço está em execução, mas nada escuta na porta ${port}. Veja data/logs.`
        : `A porta ${port} responde, mas não é a intranet.`,
    );
  } else if (!free) {
    fail(`A porta ${port} está ocupada por outro programa.`);
  } else {
    out.ok(`Porta ${port} livre.`);
  }

  // data/: existência, dono e permissões
  const dataDir = resolve(root, env.NEXHUB_DATA_DIR || "./data");
  if (!existsSync(dataDir)) {
    fail(`Diretório de dados ${dataDir} não existe.`);
  } else if (IS_WINDOWS) {
    for (const p of [dataDir, envFile]) {
      const { sids, error } = windowsSids(p);
      if (!sids) out.warn(`Não foi possível ler as permissões de ${p}${error ? ` (${error})` : ""}.`);
      else {
        const extra = sids.filter((s) => !ALLOWED_SIDS.has(s));
        if (extra.length > 0) out.warn(`${p} também é acessível por: ${[...new Set(extra)].join(", ")}.`);
        else out.ok(`Permissões de ${p} restritas.`);
      }
    }
  } else {
    const uid = linuxUserExists() ? Number(run("id", ["-u", SERVICE_USER]).stdout.trim()) : null;
    if (uid === null) fail(`Usuário "${SERVICE_USER}" não existe.`);
    const wrongOwner = [];
    const tooOpen = [];
    for (const p of walk(dataDir)) {
      const st = lstatSync(p);
      if (uid !== null && st.uid !== uid) wrongOwner.push(p);
      if (st.mode & 0o007) tooOpen.push(p);
    }
    if (wrongOwner.length > 0) {
      fail(
        `${wrongOwner.length} item(ns) em data/ com outro dono (ex.: ${wrongOwner[0]}). Corrija: sudo chown -R ${SERVICE_USER}:${SERVICE_USER} ${dataDir}`,
      );
    } else if (uid !== null) out.ok(`Tudo em data/ pertence a "${SERVICE_USER}".`);
    if (tooOpen.length > 0)
      out.warn(`${tooOpen.length} item(ns) em data/ legíveis por outros usuários (ex.: ${tooOpen[0]}).`);
    const envMode = statSync(envFile).mode & 0o777;
    if (envMode & 0o077) out.warn(`.env com permissão ${envMode.toString(8)}; o esperado é 600.`);
    else out.ok(".env com permissão 600.");
  }

  // disco (mesmo limite do /api/v1/health: < 1 GiB ou < 5%)
  if (existsSync(dataDir)) {
    const fs = statfsSync(dataDir);
    const free = fs.bavail * fs.bsize;
    const total = fs.blocks * fs.bsize;
    const text = `${(free / GiB).toFixed(1)} GiB livres de ${(total / GiB).toFixed(1)} GiB`;
    if (free < GiB || free / total < 0.05) out.warn(`Pouco espaço em disco: ${text}.`);
    else out.ok(`Disco: ${text}.`);
  }

  out.info(failures === 0 ? "\nNenhum problema crítico." : `\n${failures} problema(s) encontrado(s).`);
  return failures === 0;
}
