# Quickstart: validar a Fundação

Guia de validação ponta a ponta. Detalhes em [contracts/](contracts/) e
[data-model.md](data-model.md).

## Pré-requisitos

- Node.js 26 LTS (`node -v` ≥ 26).
- Para desenvolvimento: npm 11+, Git.

## Desenvolvimento

```bash
npm ci
npm run dev          # servidor (8020) + Vite (5173, proxy /api → 8020)
npm run check        # typecheck + lint (Biome) + testes (Vitest)
npm run build        # gera dist/ (web + dist/server.mjs)
npm run package      # gera o pacote release/nexhub-<versão>.zip
npm run bench:backup # mede backup e restauração com 1 GB de dados fictícios (SC-006/007)
```

Na primeira execução de `dev` (`scripts/dev.mjs`), um `.env.development` é criado com `NEXHUB_TRANSPORT=http`,
`NEXHUB_DATA_DIR=./.data`, e o usuário `admin` com senha impressa **uma única vez** no terminal.

## Instalação (resumo)

Na raiz do pacote extraído, como Administrador (Windows) ou root (Linux):

```bash
node setup.mjs                 # assistente interativo
node setup.mjs doctor          # diagnóstico: Node, porta, certificado, permissões, disco, serviço
node setup.mjs service status  # install | uninstall | start | stop | status

# recuperação local (auditada; não precisa reiniciar o serviço)
node setup.mjs reset-ip-ranges                     # faixas de acesso ao painel → redes privadas
node setup.mjs reset-admin-password --user=admin   # senha temporária; troca obrigatória no login
```

Modo não interativo (senhas só por variável de ambiente, nunca por argumento):

```bash
NEXHUB_SETUP_ADMIN_PASSWORD=... NEXHUB_SETUP_BACKUP_PASSWORD=... NEXHUB_SETUP_TLS_PASSPHRASE=...   node setup.mjs install --non-interactive --site-name="Nexhub" --port=443   --transport=https --tls-pfx=/caminho/cert.pfx --http-redirect-port=80 --public-origin=https://intranet.org.local   --admin-user=admin --admin-name="Administrador"
```

- Reexecutar o `install` não altera `.env`, segredos, dados nem o administrador; só aplica
  migrações e reconfigura o serviço.
- Trocar o certificado: `node setup.mjs install --update-tls --tls-pfx=novo.pfx`; o serviço é
  reiniciado para carregar o certificado. Numa instalação `http`, o mesmo comando passa para
  `https`: a origem pública `http://` vira `https://` na porta do servidor (ou use
  `--public-origin=https://...`).
- `--http-redirect-port=80` (opcional, só em `https`) escuta HTTP na porta 80 só para redirecionar
  para HTTPS. `--port` tem padrão `8020` e `--data-dir`, `./data`.
- Se o bootstrap falhar na primeira instalação, o `.env` e o `data/` recém-criados são removidos.
- `--skip-service` (testes e contêiner) não cria conta nem serviço e dá as permissões restritas
  ao próprio usuário que rodou o comando.

## Cenários de validação

| # | Cenário | Como validar | Resultado esperado |
|---|---|---|---|
| 1 | Instalação Windows (US1, SC-001) | VM Windows Server limpa + Node 26; extrair zip; `node setup.mjs` como Administrador | Serviço `nexhub` rodando; `http(s)://host:8020/` mostra o nome do site; < 10 min |
| 2 | Instalação Linux (US1) | VM Debian/Ubuntu limpa + Node 26; mesmo zip; `sudo node setup.mjs` | `systemctl status nexhub` ativo; mesmo resultado |
| 3 | Reinício (SC-002) | Reiniciar a VM | Site responde em < 1 min |
| 4 | Idempotência (FR-005) | Rodar `node setup.mjs` de novo | Nenhum segredo/dado alterado; só oferece reconfigurar serviço |
| 5 | HTTPS (FR-050) | `--transport=https` com PFX de teste; acessar via HTTP na porta de redirecionamento | Redireciona para HTTPS; cookie `__Host-nexhub_session` com `Secure` |
| 6 | Login e bloqueio (US2, SC-005) | 6 senhas erradas seguidas | 6ª recusada com `429`, mensagem genérica; evento na auditoria |
| 7 | Troca de senha (US2-3) | Logar em 2 navegadores; trocar senha em um | O outro é deslogado |
| 8 | Faixa de IP (FR-010a) | Restringir a `127.0.0.1/32`; acessar o painel de outra máquina | Painel recusado; `#/` funciona. `node setup.mjs reset-ip-ranges` restaura |
| 9 | Permissões (US3, SC-003, SC-004) | `npm run test -- authz`; depois, cronometrar no painel um administrador criando um perfil, marcando permissões e cadastrando um usuário com esse perfil, sem ajuda | Toda rota testada sem sessão / sem permissão / com permissão; alcance Próprios e por área via recurso de teste; tarefa manual concluída em < 3 min na primeira tentativa |
| 10 | Último admin (FR-027) | Tentar desativar o único admin | `409 conflict/last_admin` |
| 11 | Backup e restauração (US4, SC-006) | Criar usuário X → backup manual → excluir X → trocar a senha de backup → restaurar o backup com a **senha nova** | X volta; todos deslogados; backup `safety` aparece na lista; eventos de auditoria posteriores ao backup continuam na auditoria |
| 12 | Backup inválido (US4-4/5) | Restaurar com senha errada; enviar arquivo adulterado | `400 validation/bad_backup_password` / `422 unprocessable/invalid_backup`; nada alterado |
| 13 | Site no ar durante backup (SC-007) | `npm run bench:backup` (gera 1 GB de uploads fictícios e mede) | Backup < 5 min; `GET /` responde durante todo o processo |
| 14 | Auditoria (US5, SC-008) | Após os cenários acima, filtrar por usuário e exportar CSV | Todos os eventos presentes, com resultado correto |
| 15 | Isolamento do painel (FR-061) | `npm run test -- bundle` | Nenhum chunk público referencia código de `src/admin` |
| 16 | Acessibilidade (SC-009) | `npm run test:a11y` (axe nas telas desta fase) | Zero violações WCAG 2.2 AA |
| 17 | Docker (opcional) | `deploy/docker/README.md`: `compose.env`, `docker compose -f deploy/docker/compose.yaml run --rm -T nexhub --bootstrap < bootstrap.json`, depois `up -d` | Mesmo comportamento do cenário 1 com volume `/data`; healthcheck `healthy` |
| 18 | PWA do site público (Constituição VII) | Abrir `#/` no Chrome/Edge → "Instalar app"; abrir o app instalado; DevTools → Application → Cache Storage | App instala e abre o site; o cache contém só o shell público, sem `/api/*` nem arquivos do painel |
| 19 | Atrás de proxy (FR-050) | `--transport=proxy` com `NEXHUB_PUBLIC_ORIGIN=https://intranet.local` e `NEXHUB_TRUSTED_PROXIES` do proxy; acessar pelo proxy com TLS | Login funciona; cookie `__Host-nexhub_session` com `Secure`; HSTS presente; `X-Forwarded-For` enviado diretamente ao servidor, sem passar pelo proxy, é ignorado |
| 20 | Queda durante a restauração (FR-044) | Iniciar uma restauração e encerrar o processo à força (`taskkill /F` ou `kill -9`) no meio; subir o serviço de novo | O boot conclui ou desfaz a troca; site e painel funcionam; banco e uploads do mesmo momento |
