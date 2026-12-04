// `reset-ip-ranges` e `reset-admin-password` (T069c, contracts/cli.md): só um invólucro. Quem abre o
// banco, aplica a política de senha e grava a auditoria é o servidor empacotado (`--recover`).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { recover } from "./server-call.mjs";
import { installRoot, requirePrivilege, SetupError } from "./util.mjs";

export function recoveryCommand(command, flags) {
  // o banco e o .env pertencem à conta do serviço: sem privilégio, sai com código 2 e o
  // comando exato a repetir (contracts/cli.md). `--skip-service` (contêiner ou testes) dispensa.
  if (!flags["skip-service"]) {
    const user = typeof flags.user === "string" ? ` --user=${flags.user.trim()}` : "";
    requirePrivilege(`node setup.mjs ${command}${user}`);
  }
  const root = installRoot();
  const envFile = join(root, ".env");
  if (!existsSync(envFile)) throw new SetupError(`${envFile} não encontrado. Rode "node setup.mjs install".`);

  if (command === "reset-admin-password") {
    const user = typeof flags.user === "string" ? flags.user.trim() : "";
    if (!user)
      throw new SetupError("Informe o administrador: node setup.mjs reset-admin-password --user=<usuário>");
    const r = recover({ envFile, command, user, noDrop: Boolean(flags["skip-service"]), root });
    console.log(`Senha temporária de "${r.username}": ${r.temporaryPassword}`);
    console.log(
      "Entregue-a ao administrador: logo após entrar, o painel exige que ele defina uma senha nova.",
    );
    if (r.sessionsClosed > 0) console.log(`Sessões abertas encerradas: ${r.sessionsClosed}.`);
    console.log("O bloqueio de login dessa conta foi desfeito. Não é preciso reiniciar o serviço.");
    return;
  }

  const r = recover({ envFile, command, noDrop: Boolean(flags["skip-service"]), root });
  console.log("Faixas de acesso ao painel restauradas para o padrão (redes privadas):");
  for (const range of r.ipRanges) console.log(`  ${range.cidr}  ${range.description}`);
  console.log("Vale já, sem reiniciar o serviço. Revise as faixas em Configurações > Acesso ao painel.");
}
