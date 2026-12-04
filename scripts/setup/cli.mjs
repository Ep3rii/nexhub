// Roteamento dos subcomandos do `setup.mjs` (contracts/cli.md). Saída 0/1/2.

import { EXIT, PrivilegeError, parseArgs, SetupError } from "./util.mjs";

const HELP = `Nexhub — instalação e operação

Uso: node setup.mjs <comando> [opções]

Comandos:
  install                 Assistente de instalação (padrão). Idempotente.
  install --non-interactive --site-name=... --port=... --transport=http|https|proxy
          [--tls-pfx=... | --tls-cert=... --tls-key=...] [--http-redirect-port=80]
          [--trusted-proxies=...] --public-origin=... [--data-dir=./data]
          --admin-user=... --admin-name=...
          Senhas: NEXHUB_SETUP_ADMIN_PASSWORD, NEXHUB_SETUP_BACKUP_PASSWORD e
          NEXHUB_SETUP_TLS_PASSPHRASE (nunca por argumento).
  install --update-tls (--tls-pfx=... | --tls-cert=... --tls-key=...)
          [--public-origin=https://...] [--http-redirect-port=80]
                          Troca o certificado e reinicia o serviço. Numa instalação
                          http, passa para https (a origem http:// vira https://).
  service install|uninstall|start|stop|status
                          Registra/remove/controla o serviço (uninstall preserva data/).
  doctor                  Verifica Node, porta, certificado, permissões, disco e serviço.
  reset-ip-ranges         Volta as faixas de acesso ao painel para as redes privadas padrão.
  reset-admin-password --user=...
                          Gera senha temporária para um administrador (troca no próximo login).

Opções do install:
  --data-dir=...          Diretório de dados (padrão ./data).
  --http-redirect-port=N  Só em https: escuta HTTP na porta N e redireciona para HTTPS.

Opções gerais:
  --skip-service          Não cria conta nem serviço (contêiner ou testes).
  --help                  Mostra esta ajuda.
`;

export async function main(argv) {
  const { positional, flags } = parseArgs(argv);
  const [command = "install", sub] = positional;
  try {
    if (flags.help || command === "help") {
      console.log(HELP);
      return EXIT.ok;
    }
    switch (command) {
      case "install": {
        const { install } = await import("./install.mjs");
        await install(flags);
        return EXIT.ok;
      }
      case "service": {
        const { serviceCommand } = await import("./service.mjs");
        await serviceCommand(sub, flags);
        return EXIT.ok;
      }
      case "doctor": {
        const { doctor } = await import("./doctor.mjs");
        return (await doctor(flags)) ? EXIT.ok : EXIT.error;
      }
      case "reset-ip-ranges":
      case "reset-admin-password": {
        const { recoveryCommand } = await import("./recovery.mjs");
        recoveryCommand(command, flags);
        return EXIT.ok;
      }
      default:
        throw new SetupError(`Comando desconhecido: ${command}. Use "node setup.mjs --help".`);
    }
  } catch (err) {
    if (err instanceof PrivilegeError) {
      console.error(err.message);
      return EXIT.privilege;
    }
    if (err instanceof SetupError) {
      console.error(`Erro: ${err.message}`);
      for (const [field, msg] of Object.entries(err.fields ?? {})) console.error(`  - ${field}: ${msg}`);
      return EXIT.error;
    }
    console.error(`Erro inesperado: ${err?.message ?? err}`);
    return EXIT.error;
  }
}
