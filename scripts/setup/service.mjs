// `service install|uninstall|start|stop|status` (T051): WinSW no Windows, systemd no Linux.
// `uninstall` nunca toca em `data/` (FR-008).

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readEnvFile } from "./env-file.mjs";
import {
  assertServiceReadable,
  IS_WINDOWS,
  installRoot,
  out,
  requirePrivilege,
  run,
  runOrFail,
  SERVICE_NAME,
  SERVICE_USER,
  SetupError,
  serverEntry,
} from "./util.mjs";

const UNIT_PATH = `/etc/systemd/system/${SERVICE_NAME}.service`;

function render(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in vars)) throw new SetupError(`Variável de template desconhecida: ${k}`);
    return vars[k];
  });
}

function xmlEscape(s) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** Caminhos que o serviço usa, a partir do `.env` instalado. */
export function serviceLayout(root = installRoot()) {
  const envFile = join(root, ".env");
  const env = readEnvFile(envFile);
  if (!env)
    throw new SetupError(`Arquivo ${envFile} não encontrado. Rode "node setup.mjs install" primeiro.`);
  return {
    root,
    envFile,
    dataDir: resolve(root, env.NEXHUB_DATA_DIR || "./data"),
    port: Number(env.NEXHUB_PORT || 8020),
    redirectPort: env.NEXHUB_HTTP_REDIRECT_PORT ? Number(env.NEXHUB_HTTP_REDIRECT_PORT) : undefined,
    node: process.execPath,
    server: serverEntry(root),
  };
}

// ------------------------------------------------------------------ Windows (WinSW)

function winswDir(root) {
  return join(root, "service");
}

function winswExe(root) {
  return join(winswDir(root), `${SERVICE_NAME}.exe`);
}

function winsw(root, command, opts = {}) {
  const exe = winswExe(root);
  if (!existsSync(exe)) {
    if (opts.optional) return { status: 1, stdout: "", stderr: "" };
    throw new SetupError(`Serviço não instalado (${exe} não existe). Rode "node setup.mjs service install".`);
  }
  return run(exe, [command]);
}

function windowsInstall(layout) {
  assertServiceReadable(layout.root);
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const source = join(layout.root, "deploy", "windows", `WinSW-${arch}.exe`);
  if (!existsSync(source)) {
    throw new SetupError(
      `WinSW não encontrado em ${source}. Use o pacote gerado por "npm run package" (ele inclui o WinSW).`,
    );
  }
  const dir = winswDir(layout.root);
  mkdirSync(dir, { recursive: true });
  // reinstalação: para e remove o registro anterior antes de trocar os arquivos
  if (existsSync(winswExe(layout.root))) {
    winsw(layout.root, "stop", { optional: true });
    winsw(layout.root, "uninstall", { optional: true });
  }
  copyFileSync(source, winswExe(layout.root));
  const template = readFileSync(join(layout.root, "deploy", "windows", "nexhub.xml.tpl"), "utf8");
  const xml = render(template, {
    NODE: xmlEscape(layout.node),
    SERVER: xmlEscape(layout.server),
    ENV_FILE: xmlEscape(layout.envFile),
    ROOT: xmlEscape(layout.root),
    DATA_DIR: xmlEscape(layout.dataDir),
  });
  writeFileSync(join(dir, `${SERVICE_NAME}.xml`), xml.replace(/\r?\n/g, "\r\n"));
  runOrFail(winswExe(layout.root), ["install"], "Registro do serviço");
  out.ok("Serviço do Windows registrado (início automático, reinício em falha).");
}

// ------------------------------------------------------------------ Linux (systemd)

export function linuxUserExists() {
  return run("id", ["-u", SERVICE_USER]).status === 0;
}

/** Conta de sistema sem login; criada antes de qualquer arquivo (contracts/cli.md, passo 4). */
export function ensureServiceAccount() {
  if (IS_WINDOWS) return; // NT AUTHORITY\LocalService já existe
  if (linuxUserExists()) return;
  runOrFail(
    "useradd",
    [
      "--system",
      "--user-group",
      "--no-create-home",
      "--home-dir",
      "/nonexistent",
      "--shell",
      "/usr/sbin/nologin",
      SERVICE_USER,
    ],
    `Criação do usuário ${SERVICE_USER}`,
  );
  out.ok(`Usuário de sistema "${SERVICE_USER}" criado.`);
}

function linuxInstall(layout) {
  // a unidade do systemd separa argumentos por espaço: um caminho com espaço quebraria o
  // ExecStart e o ReadWritePaths (revisão T114)
  const withSpace = [layout.node, layout.root, layout.dataDir].find((p) => /\s/.test(p));
  if (withSpace) {
    throw new SetupError(
      `O caminho "${withSpace}" tem espaço, o que o systemd não aceita aqui. Instale numa pasta sem espaços, por exemplo /opt/nexhub.`,
    );
  }
  if (!linuxUserExists()) {
    throw new SetupError(`O usuário "${SERVICE_USER}" não existe. Rode "node setup.mjs install" primeiro.`);
  }
  runOrFail("chown", ["-R", `${SERVICE_USER}:${SERVICE_USER}`, layout.dataDir], `chown de ${layout.dataDir}`);
  const template = readFileSync(join(layout.root, "deploy", "linux", "nexhub.service.tpl"), "utf8");
  const unit = render(template, {
    NODE: layout.node,
    SERVER: layout.server,
    ENV_FILE: layout.envFile,
    ROOT: layout.root,
    DATA_DIR: layout.dataDir,
    CAPABILITIES:
      layout.port < 1024 || (layout.redirectPort !== undefined && layout.redirectPort < 1024)
        ? "AmbientCapabilities=CAP_NET_BIND_SERVICE\nCapabilityBoundingSet=CAP_NET_BIND_SERVICE"
        : "CapabilityBoundingSet=",
  });
  writeFileSync(UNIT_PATH, unit, { mode: 0o644 });
  runOrFail("systemctl", ["daemon-reload"], "systemctl daemon-reload");
  runOrFail("systemctl", ["enable", SERVICE_NAME], "systemctl enable");
  out.ok(`Serviço systemd "${SERVICE_NAME}" registrado (início automático, reinício em falha).`);
}

// ------------------------------------------------------------------ comandos

export function installService(root = installRoot()) {
  const layout = serviceLayout(root);
  if (IS_WINDOWS) windowsInstall(layout);
  else linuxInstall(layout);
}

export function startService(root = installRoot()) {
  if (IS_WINDOWS) runOrFail(winswExe(root), ["start"], "Início do serviço");
  else runOrFail("systemctl", ["restart", SERVICE_NAME], "Início do serviço");
  out.ok("Serviço iniciado.");
}

/**
 * Reinicia o serviço para recarregar o `.env` e o certificado (o servidor não recarrega TLS
 * sozinho). No WinSW, `start` não reinicia um serviço que já está rodando; `restart` sim.
 */
export function restartService(root = installRoot()) {
  if (IS_WINDOWS) runOrFail(winswExe(root), ["restart"], "Reinício do serviço");
  else runOrFail("systemctl", ["restart", SERVICE_NAME], "Reinício do serviço");
  out.ok("Serviço reiniciado.");
}

export function stopService(root = installRoot()) {
  if (IS_WINDOWS) runOrFail(winswExe(root), ["stop"], "Parada do serviço");
  else runOrFail("systemctl", ["stop", SERVICE_NAME], "Parada do serviço");
  out.ok("Serviço parado.");
}

/** Situação do serviço: "running", "stopped" ou "absent". */
export function serviceState(root = installRoot()) {
  if (IS_WINDOWS) {
    const r = winsw(root, "status", { optional: true });
    const text = `${r.stdout}${r.stderr}`.toLowerCase();
    if (r.status !== 0 && !text) return "absent";
    if (text.includes("nonexistent")) return "absent";
    return text.includes("started") || text.includes("active") ? "running" : "stopped";
  }
  if (!existsSync(UNIT_PATH)) return "absent";
  return run("systemctl", ["is-active", "--quiet", SERVICE_NAME]).status === 0 ? "running" : "stopped";
}

export function uninstallService(root = installRoot()) {
  if (IS_WINDOWS) {
    if (existsSync(winswExe(root))) {
      winsw(root, "stop", { optional: true });
      runOrFail(winswExe(root), ["uninstall"], "Remoção do serviço");
    }
    rmSync(winswDir(root), { recursive: true, force: true });
  } else if (existsSync(UNIT_PATH)) {
    run("systemctl", ["disable", "--now", SERVICE_NAME]);
    rmSync(UNIT_PATH, { force: true });
    runOrFail("systemctl", ["daemon-reload"], "systemctl daemon-reload");
  }
  out.ok("Serviço removido. Os dados em data/ e o .env foram preservados.");
}

export async function serviceCommand(sub, _flags) {
  const self = `node setup.mjs service ${sub ?? ""}`.trim();
  switch (sub) {
    case "install":
      requirePrivilege(self);
      installService();
      return;
    case "uninstall":
      requirePrivilege(self);
      uninstallService();
      return;
    case "start":
      requirePrivilege(self);
      startService();
      return;
    case "stop":
      requirePrivilege(self);
      stopService();
      return;
    case "status": {
      const state = serviceState();
      const label = { running: "em execução", stopped: "parado", absent: "não instalado" }[state];
      out.info(`Serviço ${SERVICE_NAME}: ${label}.`);
      return;
    }
    default:
      throw new SetupError("Use: node setup.mjs service install|uninstall|start|stop|status");
  }
}
