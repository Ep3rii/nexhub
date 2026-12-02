# Contrato da Linha de Comando (instalação e operação)

Todos os comandos rodam com `node setup.mjs <comando>` na raiz da instalação, idênticos em
Windows e Linux. Saída em pt-BR; código de saída `0` = sucesso, `1` = erro de validação,
`2` = falta de privilégio (com o comando exato a repetir como administrador/root).

| Comando | Descrição |
|---|---|
| `install` | Assistente interativo (padrão quando sem comando). Idempotente (FR-005). |
| `install --non-interactive --site-name=... --port=... --transport=http\|https\|proxy [--tls-pfx=... \| --tls-cert=... --tls-key=...] [--trusted-proxies=...] --public-origin=... --data-dir=... --admin-user=... --admin-name=...` | Senhas lidas de `MI_SETUP_ADMIN_PASSWORD` e `MI_SETUP_BACKUP_PASSWORD` (nunca por argumento, para não ficar no histórico). |
| `install --update-tls --tls-pfx=... \| --tls-cert=... --tls-key=...` | Copia o novo certificado para `data/tls/`, valida e reinicia o serviço. |
| `service install` / `service uninstall` | Registra/remove o serviço (WinSW no Windows, unit systemd no Linux). `uninstall` preserva `data/` (FR-008). |
| `service start\|stop\|status` | Atalhos para o gerenciador do SO. |
| `reset-ip-ranges` | Restaura `access.ipRanges` para o padrão (FR-010b). Exige execução local com acesso ao `.env`. |
| `reset-admin-password --user=...` | Gera senha temporária para um administrador (recuperação local). Registrado na auditoria. |
| `doctor` | Verifica Node, porta, certificado (validade e leitura pela conta do serviço), dono e permissões de tudo em `data/`, espaço em disco, serviço. |

Comandos que abrem o banco (`reset-*`, `install` em reexecução) são executados pelo próprio
servidor empacotado (`node dist/server.mjs --bootstrap` / `--recover <comando>`), reaproveitando
módulos, política de senha e auditoria; recusam rodar enquanto existir `data/restore.journal`;
e **rodam como a conta do serviço**:
no Linux, quando executados como root, o processo troca para o usuário `modelo-intranet`
(`process.setgid`/`setuid`) antes de abrir `data/`; ao final, `doctor` confirma que nenhum arquivo
de `data/` ficou com outro dono. No Windows, os arquivos herdam a ACL de `data/` (LocalService +
Administradores).

## Fluxo do `install`

1. Verifica versão do Node (≥ 26) e se a porta está livre (edge case).
2. Pergunta: nome do site, porta, transporte (+ certificado; ou proxies confiáveis), origem pública (URL que os usuários digitam), diretório de dados,
   usuário/nome/senha do administrador (com confirmação e política de senha), senha de backup
   (mínimo 12 caracteres, com confirmação e aviso de irrecuperabilidade).
3. Se `.env` já existe: não altera segredos nem dados; oferece apenas reconfigurar serviço.
4. Cria (se não existir) a conta de serviço sem privilégios: usuário de sistema
   `modelo-intranet` no Linux (`useradd --system`); `NT AUTHORITY\LocalService` no Windows. A
   conta existe antes de qualquer arquivo ser gravado, para que `chown`/ACL e a troca de usuário
   dos comandos que abrem o banco funcionem já na primeira instalação.
5. Gera `MI_SESSION_SECRET` e `MI_BACKUP_SIGNING_SEED`, grava `.env` com permissões restritas, cria `data/` (e copia o
   certificado para `data/tls/`), aplica migrações, cria o administrador e gera o keyring de
   backup (par X25519 com a chave privada cifrada pela senha de backup, ver backup-format.md).
6. Dá à conta de serviço acesso de escrita só a `data/` (e leitura ao `.env`).
7. Registra e inicia o serviço com início automático e reinício em falha (FR-004).
8. Mostra a URL de acesso e `#/admin`. Nunca imprime segredos (FR-003).

## Serviço

- **Windows**: `deploy/windows/modelo-intranet.xml` (WinSW v2.14) — `serviceaccount` =
  `NT AUTHORITY\LocalService`, `executable` = `node.exe` detectado,
  `arguments` = `dist/server.mjs`, `onfailure action="restart" delay="10 sec"`,
  `startmode=Automatic`, logs em `data/logs/`.
- **Linux**: `deploy/linux/modelo-intranet.service` — `User=modelo-intranet`,
  `Restart=on-failure`, `NoNewPrivileges=yes`, `ProtectSystem=strict`,
  `ReadWritePaths=<data dir>`, `PrivateTmp=yes`, `AmbientCapabilities=CAP_NET_BIND_SERVICE`
  só se porta < 1024.
- **Docker (opcional)**: `Dockerfile` (Node 26 LTS slim, usuário não-root, volume `/data`) e
  `compose.yaml`; configuração por variáveis de ambiente equivalentes ao `.env`.
