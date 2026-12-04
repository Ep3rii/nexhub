// `install` (T046/T055): assistente interativo e modo `--non-interactive`, idempotente (FR-005).
// Ordem do contracts/cli.md: Node/porta → perguntas → conta do serviço → .env/data/tls →
// bootstrap pelo servidor → permissões → serviço → URLs. Nunca imprime segredos (FR-003).

import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  newSecret,
  permsFor,
  readEnvFile,
  restrictDataDir,
  restrictFile,
  updateEnvFile,
  writeEnvFile,
} from "./env-file.mjs";
import { bootstrap, checkTls } from "./server-call.mjs";
import {
  ensureServiceAccount,
  installService,
  restartService,
  serviceState,
  startService,
} from "./service.mjs";
import { assertTlsSourceReadable, installTls, tlsEnvForSource, tlsSourceFromFlags } from "./tls.mjs";
import {
  assertNodeVersion,
  assertServiceReadable,
  createPrompter,
  defaultHostname,
  IS_WINDOWS,
  installRoot,
  out,
  portFree,
  requirePrivilege,
  SetupError,
} from "./util.mjs";

const BACKUP_MIN = 12;
const TRANSPORTS = ["http", "https", "proxy"];

const str = (v) => (typeof v === "string" ? v.trim() : undefined);

function parsePort(v, field = "port") {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535)
    throw new SetupError("Porta inválida.", { [field]: "1 a 65535" });
  return n;
}

function suggestOrigin(transport, port) {
  const scheme = transport === "http" ? "http" : "https";
  const defaultPort = scheme === "https" ? 443 : 80;
  const host = defaultHostname();
  if (transport === "proxy") return `https://${host}`;
  return port === defaultPort ? `${scheme}://${host}` : `${scheme}://${host}:${port}`;
}

function originProblem(v) {
  try {
    const u = new URL(v);
    if ((u.protocol === "http:" || u.protocol === "https:") && u.pathname === "/" && !u.search && !u.hash)
      return null;
  } catch {}
  return "Informe uma origem como https://intranet.org.local (sem caminho).";
}

function backupProblem(v) {
  return [...v].length < BACKUP_MIN ? `A senha de backup deve ter no mínimo ${BACKUP_MIN} caracteres.` : null;
}

// ------------------------------------------------------------------ coleta

function answersFromFlags(flags) {
  const missing = {};
  const need = (key, label) => {
    const v = str(flags[key]);
    if (!v) missing[`--${key}`] = label;
    return v;
  };
  const siteName = need("site-name", "nome do site");
  const transport = need("transport", "http, https ou proxy");
  const portRaw = str(flags.port) ?? "8020";
  const publicOrigin = need("public-origin", "URL que os usuários digitam");
  const dataDir = str(flags["data-dir"]) ?? "./data";
  const adminUser = need("admin-user", "usuário do administrador");
  const adminName = need("admin-name", "nome do administrador");
  const adminPassword = process.env.NEXHUB_SETUP_ADMIN_PASSWORD;
  const backupPassword = process.env.NEXHUB_SETUP_BACKUP_PASSWORD;
  if (!adminPassword) missing.NEXHUB_SETUP_ADMIN_PASSWORD = "senha do administrador (variável de ambiente)";
  if (!backupPassword) missing.NEXHUB_SETUP_BACKUP_PASSWORD = "senha de backup (variável de ambiente)";
  if (Object.keys(missing).length > 0)
    throw new SetupError("Faltam opções para o modo não interativo.", missing);

  if (!TRANSPORTS.includes(transport))
    throw new SetupError("Transporte inválido.", { "--transport": "http, https ou proxy" });
  const port = parsePort(portRaw, "--port");
  const tls = tlsSourceFromFlags(flags);
  if (transport === "https" && !tls)
    throw new SetupError("Em https, informe --tls-pfx ou --tls-cert/--tls-key.");
  if (transport !== "https" && tls) throw new SetupError("Certificado só vale com --transport=https.");
  const trustedProxies = str(flags["trusted-proxies"]) ?? "";
  if (transport === "proxy" && !trustedProxies)
    throw new SetupError("Em proxy, informe --trusted-proxies (CIDR).");
  const originErr = originProblem(publicOrigin);
  if (originErr) throw new SetupError(originErr, { "--public-origin": originErr });
  const backupErr = backupProblem(backupPassword);
  if (backupErr) throw new SetupError(backupErr, { NEXHUB_SETUP_BACKUP_PASSWORD: backupErr });
  const redirect = str(flags["http-redirect-port"]);
  return {
    siteName,
    transport,
    port,
    tls,
    tlsPassphrase: process.env.NEXHUB_SETUP_TLS_PASSPHRASE ?? "",
    trustedProxies,
    publicOrigin: new URL(publicOrigin).origin,
    dataDir,
    httpRedirectPort: redirect ? parsePort(redirect, "--http-redirect-port") : undefined,
    admin: { username: adminUser, displayName: adminName, password: adminPassword },
    backupPassword,
  };
}

async function answersInteractive(ask, flags) {
  out.title("Nexhub — instalação");
  const siteName = await ask.text("Nome do site", str(flags["site-name"]) ?? "Nexhub", (v) =>
    v ? null : "Informe um nome.",
  );
  const port = Number(
    await ask.text("Porta", str(flags.port) ?? "8020", (v) => {
      const n = Number(v);
      return Number.isInteger(n) && n >= 1 && n <= 65535 ? null : "Porta entre 1 e 65535.";
    }),
  );
  out.info("Transporte: https (certificado próprio), proxy (atrás de um proxy reverso) ou http (só testes).");
  const transport = await ask.choice("Transporte", TRANSPORTS, str(flags.transport) ?? "https");
  let tls = null;
  let tlsPassphrase = "";
  let trustedProxies = "";
  let httpRedirectPort;
  if (transport === "https") {
    const kind = await ask.choice("Formato do certificado", ["pfx", "pem"], "pfx");
    const exists = (v) => (v && existsSync(v) ? null : "Arquivo não encontrado.");
    if (kind === "pfx") {
      tls = { pfx: resolve(await ask.text("Caminho do arquivo .pfx", undefined, exists)) };
      tlsPassphrase = await ask.secret("Senha do .pfx (Enter se não tiver)", () => null);
    } else {
      tls = {
        cert: resolve(await ask.text("Caminho do certificado (.crt/.pem)", undefined, exists)),
        key: resolve(await ask.text("Caminho da chave privada (.key)", undefined, exists)),
      };
    }
    if (await ask.confirm("Redirecionar a porta 80 (HTTP) para HTTPS?", false)) httpRedirectPort = 80;
  } else if (transport === "proxy") {
    trustedProxies = await ask.text(
      "Endereços do proxy (CIDR, separados por vírgula)",
      "127.0.0.1/32",
      (v) => (v ? null : "Informe ao menos um."),
    );
  }
  const publicOrigin = await ask.text(
    "Endereço que os usuários vão digitar",
    str(flags["public-origin"]) ?? suggestOrigin(transport, port),
    originProblem,
  );
  const dataDir = await ask.text("Diretório de dados", str(flags["data-dir"]) ?? "./data", (v) =>
    v ? null : "Informe um diretório.",
  );
  out.title("Administrador");
  const username = await ask.text("Usuário", str(flags["admin-user"]) ?? "admin", (v) =>
    /^[a-z0-9._-]{3,40}$/.test(v)
      ? null
      : "3 a 40 caracteres: minúsculas, números, ponto, hífen ou sublinhado.",
  );
  const displayName = await ask.text("Nome", str(flags["admin-name"]) ?? "Administrador", (v) =>
    v ? null : "Informe o nome.",
  );
  const password = await ask.secret("Senha do administrador", (v) => (v ? null : "Informe a senha."));
  const backupPassword = await askBackupPassword(ask);
  return {
    siteName,
    transport,
    port,
    tls,
    tlsPassphrase,
    trustedProxies,
    publicOrigin: new URL(publicOrigin).origin,
    dataDir,
    httpRedirectPort,
    admin: { username, displayName, password },
    backupPassword,
  };
}

async function askBackupPassword(ask) {
  out.title("Senha de backup");
  out.warn(
    "Ela cifra os backups. Se for perdida, NENHUM backup poderá ser restaurado; guarde-a em local seguro.",
  );
  return ask.secret(`Senha de backup (mínimo ${BACKUP_MIN} caracteres)`, backupProblem);
}

// ------------------------------------------------------------------ etapas

function envValues(a, tlsEnv) {
  return {
    NEXHUB_DATA_DIR: a.dataDir,
    NEXHUB_PORT: String(a.port),
    NEXHUB_TRANSPORT: a.transport,
    ...tlsEnv,
    NEXHUB_HTTP_REDIRECT_PORT: a.httpRedirectPort === undefined ? undefined : String(a.httpRedirectPort),
    NEXHUB_TRUSTED_PROXIES: a.trustedProxies || undefined,
    NEXHUB_PUBLIC_ORIGIN: a.publicOrigin,
    NEXHUB_SESSION_SECRET: newSecret(),
    NEXHUB_BACKUP_SIGNING_SEED: newSecret(),
    NEXHUB_LOG_LEVEL: "info",
  };
}

function printAccess(env) {
  const origin = env.NEXHUB_PUBLIC_ORIGIN;
  out.title("Pronto");
  out.info(`Site:   ${origin}/`);
  out.info(`Painel: ${origin}/#/admin`);
  if (env.NEXHUB_TRANSPORT === "http") {
    out.warn(
      "ATENÇÃO: o site está em HTTP sem criptografia. Senhas e sessões trafegam em texto puro na rede. " +
        'Use só para testes; em produção ative o HTTPS com "node setup.mjs install --update-tls --tls-pfx=..." ou use um proxy HTTPS.',
    );
  }
}

async function setupService(root, skipService, interactive, ask) {
  if (skipService) {
    out.info("Serviço não registrado (--skip-service). Inicie com: node dist/server.mjs --env=.env");
    return;
  }
  if (interactive && serviceState(root) !== "absent") {
    if (!(await ask.confirm("O serviço já existe. Reconfigurar e reiniciar?", true))) return;
  }
  installService(root);
  startService(root);
}

function inputFromFlags(flags) {
  const input = {};
  const siteName = str(flags["site-name"]);
  if (siteName) input.siteName = siteName;
  const username = str(flags["admin-user"]);
  const displayName = str(flags["admin-name"]);
  const password = process.env.NEXHUB_SETUP_ADMIN_PASSWORD;
  if (username && displayName && password) input.admin = { username, displayName, password };
  if (process.env.NEXHUB_SETUP_BACKUP_PASSWORD)
    input.backupPassword = process.env.NEXHUB_SETUP_BACKUP_PASSWORD;
  return input;
}

/** Reexecução: `.env` existe → não muda segredos nem dados; só migrações e serviço. */
async function rerun({ root, envFile, flags, interactive, ask, skipService }) {
  const env = readEnvFile(envFile);
  out.info(
    `Instalação existente encontrada (${envFile}). Segredos, dados e administrador não serão alterados.`,
  );
  const dataDir = resolve(root, env.NEXHUB_DATA_DIR || "./data");
  const perms = permsFor(skipService);
  if (existsSync(dataDir)) restrictDataDir(dataDir, perms);
  // só usados se uma instalação anterior parou antes de criar o admin ou o keyring
  const input = interactive ? {} : inputFromFlags(flags);
  for (;;) {
    try {
      const r = bootstrap({ envFile, input, noDrop: skipService, root });
      out.ok(
        r.adminCreated || r.keyringCreated
          ? "Banco atualizado e dados iniciais concluídos."
          : "Banco atualizado.",
      );
      break;
    } catch (err) {
      // instalação interrompida antes do bootstrap: completa o que faltar
      if (!(err instanceof SetupError) || !interactive || !err.fields) throw err;
      const f = err.fields;
      if (!f.admin && !f.siteName && !f.backupPassword) throw err;
      out.warn("A instalação anterior não terminou; faltam alguns dados.");
      if (f.siteName) input.siteName = await ask.text("Nome do site", "Nexhub");
      if (f.admin) {
        input.admin = {
          username: await ask.text("Usuário do administrador", "admin"),
          displayName: await ask.text("Nome do administrador", "Administrador"),
          password: await ask.secret("Senha do administrador"),
        };
      }
      if (f.backupPassword) input.backupPassword = await askBackupPassword(ask);
    }
  }
  if (existsSync(dataDir)) restrictDataDir(dataDir, perms);
  await setupService(root, skipService, interactive, ask);
  printAccess(env);
}

async function freshInstall({ root, envFile, flags, interactive, ask, skipService }) {
  let a = interactive ? await answersInteractive(ask, flags) : answersFromFlags(flags);

  if (!(await portFree(a.port))) {
    throw new SetupError(`A porta ${a.port} já está em uso. Escolha outra (--port) ou libere-a.`);
  }
  if (a.tls) assertTlsSourceReadable(a.tls);

  // valida a configuração inteira (e o certificado) no próprio servidor, sem gravar nada
  const planned = envValues(a, a.tls ? tlsEnvForSource(a.tls, a.tlsPassphrase) : {});
  checkTls({ envFile, overrides: { ...planned, NEXHUB_DATA_DIR: resolve(root, a.dataDir) }, root });
  out.ok("Configuração válida.");

  // passo 4: a conta do serviço existe antes de qualquer arquivo
  const perms = permsFor(skipService);
  if (!skipService) ensureServiceAccount();

  const dataDir = resolve(root, a.dataDir);
  const createdDataDir = !existsSync(dataDir);
  let values;
  try {
    mkdirSync(join(dataDir, "logs"), { recursive: true });
    restrictDataDir(dataDir, perms);
    const tlsEnv = a.tls
      ? installTls({ source: a.tls, passphrase: a.tlsPassphrase, dataDir, root, perms })
      : {};
    values = { ...planned, ...tlsEnv };
    writeEnvFile(envFile, values, perms);
    out.ok(".env gravado com permissões restritas.");

    for (;;) {
      try {
        const r = bootstrap({
          envFile,
          input: { siteName: a.siteName, admin: a.admin, backupPassword: a.backupPassword },
          noDrop: skipService,
          root,
        });
        out.ok(
          `Banco criado${r.adminCreated ? `, administrador "${a.admin.username}" cadastrado` : ""} e chave de backup gerada.`,
        );
        break;
      } catch (err) {
        if (!(err instanceof SetupError) || !interactive) throw err;
        const fields = Object.keys(err.fields ?? {});
        if (fields.length === 0) throw err;
        out.fail(err.message);
        for (const [k, m] of Object.entries(err.fields)) out.info(`  - ${k}: ${m}`);
        if (fields.some((k) => k.startsWith("admin.username"))) {
          a = { ...a, admin: { ...a.admin, username: await ask.text("Usuário", a.admin.username) } };
        }
        if (fields.some((k) => k.startsWith("admin.password"))) {
          a = { ...a, admin: { ...a.admin, password: await ask.secret("Senha do administrador") } };
        }
        if (fields.includes("backupPassword")) a = { ...a, backupPassword: await askBackupPassword(ask) };
      }
    }
  } catch (err) {
    // primeira instalação que falhou: não deixa meia instalação para trás
    rmSync(envFile, { force: true });
    if (createdDataDir) rmSync(dataDir, { recursive: true, force: true });
    throw err;
  }
  restrictDataDir(dataDir, perms); // arquivos criados pelo bootstrap
  await setupService(root, skipService, interactive, ask);
  printAccess(values);
}

/** Origem `http://` vira `https://` na porta do servidor (443 fica implícita). */
function httpsOrigin(origin, port) {
  const u = new URL(origin);
  if (u.protocol === "https:") return u.origin;
  const p = Number(port) || 8020;
  return p === 443 ? `https://${u.hostname}` : `https://${u.hostname}:${p}`;
}

/**
 * `--update-tls`: troca o certificado de uma instalação https, ou passa uma instalação http
 * para https (grava NEXHUB_TRANSPORT=https e corrige a origem pública `http://`). Tudo é
 * validado pelo servidor (`--check-tls`) antes de gravar; depois o serviço é reiniciado.
 */
async function updateTls({ root, envFile, flags, interactive, ask, skipService }) {
  const env = readEnvFile(envFile);
  if (!env)
    throw new SetupError(`Arquivo ${envFile} não encontrado. Rode "node setup.mjs install" primeiro.`);
  if (env.NEXHUB_TRANSPORT === "proxy") {
    throw new SetupError(
      'O transporte atual é "proxy": o certificado fica no proxy reverso, não no Nexhub. --update-tls vale em http e https.',
    );
  }
  const switching = env.NEXHUB_TRANSPORT === "http";
  let source = tlsSourceFromFlags(flags);
  let passphrase = process.env.NEXHUB_SETUP_TLS_PASSPHRASE ?? "";
  if (!source && interactive) {
    const p = await ask.text("Caminho do novo .pfx (ou do certificado .crt/.pem)", undefined, (v) =>
      v && existsSync(v) ? null : "Arquivo não encontrado.",
    );
    if (p.toLowerCase().endsWith(".pfx") || p.toLowerCase().endsWith(".p12")) {
      source = { pfx: resolve(p) };
      passphrase = await ask.secret("Senha do .pfx (Enter se não tiver)", () => null);
    } else {
      source = { cert: resolve(p), key: resolve(await ask.text("Caminho da chave privada (.key)")) };
    }
  }
  if (!source) throw new SetupError("Informe --tls-pfx ou --tls-cert/--tls-key.");
  assertTlsSourceReadable(source);

  // origem pública e redirecionamento: só mudam ao passar de http para https, ou se informados
  const changes = {};
  const originFlag = str(flags["public-origin"]);
  if (originFlag) {
    const err = originProblem(originFlag);
    if (err) throw new SetupError(err, { "--public-origin": err });
    if (!originFlag.startsWith("https://"))
      throw new SetupError("Em https, a origem pública deve começar com https://.", {
        "--public-origin": "https://...",
      });
  }
  if (switching) {
    changes.NEXHUB_TRANSPORT = "https";
    let origin = originFlag
      ? new URL(originFlag).origin
      : httpsOrigin(env.NEXHUB_PUBLIC_ORIGIN, env.NEXHUB_PORT);
    if (interactive && !originFlag) {
      origin = await ask.text(
        "Endereço que os usuários vão digitar",
        origin,
        (v) => originProblem(v) ?? (v.startsWith("https://") ? null : "Em https, use https://."),
      );
      origin = new URL(origin).origin;
    }
    changes.NEXHUB_PUBLIC_ORIGIN = origin;
  } else if (originFlag) {
    changes.NEXHUB_PUBLIC_ORIGIN = new URL(originFlag).origin;
  }
  const redirect = str(flags["http-redirect-port"]);
  if (redirect) {
    changes.NEXHUB_HTTP_REDIRECT_PORT = String(parsePort(redirect, "--http-redirect-port"));
  } else if (
    switching &&
    interactive &&
    (await ask.confirm("Redirecionar a porta 80 (HTTP) para HTTPS?", false))
  ) {
    changes.NEXHUB_HTTP_REDIRECT_PORT = "80";
  }

  const clear = {
    NEXHUB_TLS_PFX: undefined,
    NEXHUB_TLS_PFX_PASSPHRASE: undefined,
    NEXHUB_TLS_CERT: undefined,
    NEXHUB_TLS_KEY: undefined,
  };
  // valida o novo certificado (e o transporte novo) com o resto do .env atual
  // `.env` inexistente: só as variáveis passadas valem (as NEXHUB_TLS_* antigas não interferem)
  const info = checkTls({
    envFile: join(root, ".env.validacao-inexistente"),
    overrides: { ...env, ...clear, ...changes, ...tlsEnvForSource(source, passphrase) },
    root,
  });
  const perms = permsFor(skipService);
  const dataDir = resolve(root, env.NEXHUB_DATA_DIR || "./data");
  const tlsEnv = installTls({ source, passphrase, dataDir, root, perms });
  updateEnvFile(envFile, { ...clear, ...changes, ...tlsEnv }, perms);
  out.ok(`Certificado atualizado (válido até ${info.validTo?.slice(0, 10) ?? "?"}).`);
  if (switching)
    out.ok(`Transporte alterado de http para https. Novo endereço: ${changes.NEXHUB_PUBLIC_ORIGIN}/`);
  if (!skipService) {
    const state = serviceState(root);
    // systemd: a unidade só ganha CAP_NET_BIND_SERVICE para portas < 1024 ao ser gerada de novo
    if (state !== "absent" && !IS_WINDOWS && changes.NEXHUB_HTTP_REDIRECT_PORT) installService(root);
    // o servidor só lê o certificado ao subir: um serviço em execução precisa reiniciar
    if (state === "running") restartService(root);
    else if (state === "stopped") startService(root);
  }
}

export async function install(flags) {
  assertNodeVersion();
  const root = installRoot();
  const envFile = join(root, ".env");
  const interactive = !flags["non-interactive"];
  const skipService = Boolean(flags["skip-service"]);
  const self = `node setup.mjs install${flags["update-tls"] ? " --update-tls" : ""}`;
  if (!skipService) {
    requirePrivilege(self);
    assertServiceReadable(root);
  }

  const ask = interactive ? createPrompter() : null;
  try {
    const ctx = { root, envFile, flags, interactive, ask, skipService };
    if (flags["update-tls"]) await updateTls(ctx);
    else if (existsSync(envFile)) await rerun(ctx);
    else await freshInstall(ctx);
  } finally {
    ask?.close();
  }
  restrictFileIfPresent(envFile, permsFor(skipService));
}

function restrictFileIfPresent(path, perms) {
  if (existsSync(path)) restrictFile(path, perms);
}
