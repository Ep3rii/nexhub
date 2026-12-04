# Research: Fundação da Plataforma

Pesquisa de 2026-12-02. Cada item: Decisão / Justificativa / Alternativas.

## R1. Runtime

- **Decisão**: **Node.js 26 LTS** exclusivo (`engines.node >= 26`), no CI e na imagem Docker.
- **Justificativa**: o Node 26 é o LTS ativo desde 2026-10-28, com suporte mais longo que o 24
  (que está em manutenção até 2028-04-30). `node:sqlite` já roda sem flag desde a 24.15, e o
  26 traz a mesma API ou uma mais estável. Testar uma versão só simplifica o CI. Decisão do
  responsável em 2026-12-02; constituição emendada para 1.0.1.
- **Alternativas**: ≥ 24.15 com recomendação do 26 (rejeitada pelo responsável); só Node 24
  (linha em manutenção).
- **A verificar no início da implementação**: o índice de estabilidade de `node:sqlite` no 26 e
  a presença de `backup()`, `defensive` e `isTransaction` (esperado: sem regressão).

## R2. Banco de dados

- **Decisão**: `node:sqlite` (`DatabaseSync`) com `PRAGMA journal_mode=WAL`,
  `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL` e `defensive` ativo. As
  transações usam um helper próprio (`BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK`, com `isTransaction`).
  O snapshot de backup usa `sqlite.backup()` (API online, assíncrona).
- **Justificativa**: já vem no Node e não tem binário nativo (Constituição II). O WAL permite
  leitura simultânea durante o backup (SC-007). A API síncrona é adequada para o volume previsto
  (centenas de leitores, dezenas de editores).
- **Alternativas**: `better-sqlite3` (nativo, proibido); `sql.js`/WASM (tudo em memória, ruim
  com 1 GB); um ORM como Drizzle ou Kysely (camada extra; o SQL parametrizado fica nos
  repositórios de cada módulo, e Kysely pode ser reconsiderado na fase 003 se as consultas
  crescerem).

## R3. Servidor HTTP

- **Decisão**: **Hono 4.x** com `@hono/node-server` 2.x. Uso `secureHeaders`, `bodyLimit` e
  `serveStatic` da biblioteca. O CSRF é próprio (token da sessão + `Origin`/`Sec-Fetch-Site`);
  o middleware `csrf` do Hono, que só confere a origem, fica como camada adicional. O HTTPS usa
  `createServer: https.createServer` com PFX ou PEM.
- **Justificativa**: zero dependências, JS puro, MIT, baseado em Web Standards e integrado ao
  Zod. É pequeno, o que facilita auditar. Fixo a versão 4.x porque o v5 está em RC.
- **Alternativas**: Fastify 5 (cerca de 15 dependências, sistema de plugins maduro; seria
  escolhido se precisássemos do ecossistema de plugins, o que a constituição desencoraja);
  Express (antigo, sem tipos nativos).

## R4. Validação e contratos compartilhados

- **Decisão**: **Zod 4.x** no pacote `packages/shared`, usado pelo servidor (validação das
  rotas) e pelo painel (formulários).
- **Justificativa**: uma fonte única para os tipos (Constituição III), sem dependências, MIT.
- **Alternativas**: Valibot (menor, ecossistema menor); JSON Schema + Ajv (verboso, sem tipos
  inferidos).

## R5. Senhas e sessões

- **Decisão**: `crypto.scrypt` com N=2^17, r=8, p=1, sal de 16 B e hash de 32 B, comparado com
  `timingSafeEqual`. O formato guarda os parâmetros, para permitir aumentá-los depois
  (rehash no login). Cuidados obrigatórios (verificados no Node 26.14):
  - cada hash usa 128 MiB (128·N·r), acima do `maxmem` padrão do Node (32 MiB), que faz a chamada
    falhar com `ERR_CRYPTO_INVALID_SCRYPT_PARAMS`; usar sempre `maxmem: 256 MiB`;
  - um semáforo limita a **1 hash por vez** no processo (128 MiB de pico; cerca de 3 logins por segundo, suficiente para dezenas de usuários do painel), e as demais
    tentativas aguardam numa fila de no máximo 20; com a fila cheia, o login responde `429 locked`
    com `retryAfterSeconds: 1`; isso mantém o processo dentro do orçamento de memória do plano;
  - durante um bloqueio (FR-013) o login é recusado **sem** calcular hash: a chave de bloqueio
    vale igualmente para nomes inexistentes, então a resposta não revela nada e o atacante não
    ocupa o semáforo;
  - login com usuário inexistente ou desativado (fora de bloqueio) ainda calcula um hash contra
    um hash fictício fixo, para que o tempo de resposta não revele se a conta existe (FR-013). A sessão é um token aleatório de 32 B no cookie; o banco guarda só o
  SHA-256. A lista de senhas comuns (as 10 mil mais frequentes) fica embutida no pacote.
- **Justificativa**: nativo no Node, recomendado pela OWASP quando não há Argon2id disponível.
- **Alternativas**: Argon2id (exige binding nativo ou WASM pesado); JWT (revogação
  difícil, contrária à FR-014).

## R6. Formato e cifragem do backup

- **Decisão**: formato próprio `.nxbk`, descrito em
  [contracts/backup-format.md](contracts/backup-format.md): **tar** (node-tar 8.x) → gzip
  (`node:zlib`) → **AEAD por blocos no padrão STREAM** (AES-256-GCM em blocos de 1 MiB, nonce
  = prefixo‖contador‖flag de último bloco, cabeçalho como AAD). A chave de cada arquivo vem de
  um **par de chaves X25519 da instalação**: o servidor guarda a chave pública e a chave privada
  cifrada pela senha de backup (scrypt + AES-256-GCM). Cada backup gera um par efêmero,
  `X25519 → HKDF-SHA256 → fileKey + checkKey`; o `keyCheck` (HMAC do header) distingue senha
  errada (falha ao abrir a chave privada) de arquivo adulterado (falha do `keyCheck` ou de um
  bloco).
- **Por que um par de chaves**: o backup automático precisa cifrar sem ninguém digitar a senha
  (FR-041) e o arquivo não pode ser aberto sem ela (FR-042a). Uma chave derivada só da senha
  exigiria guardar a senha ou a chave; um par de chaves cifra com a parte pública e só a senha
  libera a parte privada. Trocar a senha gera um par novo e recifra o cofre com todas as chaves
  privadas (FR-042b), de modo que a senha antiga não abre backups posteriores à troca. X25519, HKDF,
  exportação PKCS8 e AES-GCM são nativos do `node:crypto` (verificado no Node 26.14), sem
  dependências.
- **Justificativa**: um único fluxo GCM entrega o texto em claro antes de validar a tag e tem
  limite de tamanho. O STREAM (usado pelo age e pelo Tink) detecta truncamento e reordenação.
  São cerca de 100 linhas sobre `node:crypto`, sem dependência nativa. A implementação MUST
  passar por revisão de segurança e ter testes de adulteração, truncamento e reordenação.
- **node-tar 8**: JS puro, sem dependências, licença BlueOak-1.0.0 (permissiva, compatível).
  Tem proteção nativa contra `..`, caminhos absolutos e symlinks, e acrescentamos um `filter`
  que recusa links e limita o tamanho de cada entrada. **A verificar no T089**: o tipo de stream
  retornado por `create()` na v8 (a pesquisa indicou Web `ReadableStream`, adaptável com
  `Readable.fromWeb`; a v7 retorna um stream Minipass). Se a API divergir, o adaptador fica
  isolado em `format.ts`.
- **Restauração**: o banco é acessado por um `DbHandle` que pode ser fechado e reaberto; a troca
  de arquivos usa renomeações no mesmo volume sob um journal (`data/restore.journal`) que o boot
  conclui ou desfaz; a auditoria posterior ao backup é copiada para o banco restaurado
  (detalhes em backup-format.md).
- **Envio de backup**: corpo bruto (`application/octet-stream`) gravado em stream, porque o
  `parseBody`/`formData` do Hono carrega o multipart inteiro na memória.
- **Alternativas**: zip (sem streaming de escrita simples em JS puro); um tar próprio (mais
  código a manter); um fluxo GCM único (inseguro, como explicado acima); chave derivada só da
  senha (impede o backup automático sem guardar a senha); multipart com busboy (dependência a
  mais, sem ganho sobre o corpo bruto).

## R7. Serviço do sistema operacional

- **Decisão**:
  - **Windows**: **WinSW v2.14.x** (`WinSW-x64.exe`/`-arm64.exe`, MIT, redistribuído com a
    licença). Roda com a conta **`NT AUTHORITY\LocalService`** (pouco privilégio, sem senha),
    com ACL de escrita apenas em `data/`. `onfailure restart 10 s`, `stoptimeout 15 s`
    (a aplicação trata o Ctrl+C e fecha o banco).
  - **Linux**: unit **systemd** com usuário dedicado `nexhub` e endurecimento
    (`ProtectSystem=strict`, `NoNewPrivileges`, `ReadWritePaths`).
- **Justificativa**: o WinSW voltou a ter manutenção (v2.14.2 em 2026-11-29); a v3 continua
  alpha desde 2023 e foi descartada. A LocalService evita gerenciar senha de conta.
- **Verificado na implementação (US1)**: `WinSW-x64.exe` e `WinSW-arm64.exe` da v2.14.2 são
  autocontidos (~18 MB, sem .NET Framework); o `WinSW.NET462.exe` não é necessário. Os binários
  **não ficam no repositório**: `scripts/package.mjs` os baixa do release oficial e confere o
  SHA-256 fixado em `scripts/winsw.mjs` (x64 `77bc980a…f622448`, arm64 `064557d9…302a903`);
  hash divergente aborta o empacotamento. A licença vai em `deploy/windows/LICENSE-WinSW.txt`.
  O `service install` copia o executável para `service/nexhub.exe` com o XML gerado do
  template ao lado (mesmo nome-base, exigência do WinSW).
- **Alternativas**: NSSM (sem manutenção desde 2017); `node-windows` (gera o WinSW por baixo,
  com camada extra); conta virtual `NT SERVICE\…` (suporte incerto no WinSW v2).

## R8. Frontend

- **Decisão**: React 19, Vite, Tailwind CSS 4, roteamento por hash com um roteador próprio
  mínimo (cerca de 60 linhas, `hashchange`). O painel fica em chunk separado, carregado só ao
  abrir `#/admin` (`import()` dinâmico). O PWA usa um service worker próprio (`apps/web/pwa/`), gerado por um pequeno plugin do Vite que pré-carrega só o casco público e falha o build se algo de `src/admin` entrar nele; o manifest é servido pelo servidor com o nome atual do site. Decisão da US6 (2026-12-03), no lugar do `vite-plugin-pwa` previsto: sem dependência nova (Workbox), controle total do que é cacheado (nunca `/api` nem o painel) e o nome do site muda sem novo build. Na 003 o mesmo service worker ganha o cache offline de notícias.
  Os componentes acessíveis do painel são próprios, sobre primitivas da **Radix UI**
  (diálogo, menu, abas), e os ícones vêm do `lucide-react`.
- **Justificativa**: alinhado ao modelo de referência. O roteador próprio evita uma dependência
  para só 2 áreas de rotas. A Radix resolve foco e ARIA (Constituição VII).
- **CSP e Radix (decidido na Phase 2)**: Dialog e Select da Radix injetam `<style>` em tempo de
  execução (`react-remove-scroll` e a lista do Select). Para manter `style-src` sem
  `'unsafe-inline'`, o servidor gera um nonce por resposta, o injeta no `index.html` e o
  frontend o repassa à Radix (contracts/api.md, cabeçalhos). Alternativas avaliadas: elementos
  nativos `<dialog>`/`<select>` (0 KB, mas lista sem estilo uniforme) e `'unsafe-inline'`
  (enfraquece a proteção contra estilos injetados em conteúdo publicado). Custo medido: +≈24 KB
  gzip no chunk do painel.
- **Alternativas**: React Router ou TanStack Router (mais do que o necessário nesta fase,
  podem ser reconsiderados na 002); shadcn/ui (gera código copiado, bom candidato para a
  base visual).

## R9. Construtor visual (preparação para a fase 002)

> **Superado em 2026-12-04** pela decisão D1 da especificação 002: editor próprio sobre
> `@dnd-kit`, sem Puck (ver `specs/002-site-builder/research.md`). Mantido como histórico.

- **Decisão**: **`@puckeditor/core` 0.24.x** com versão fixa (exata, sem `^`). A fase 001 só
  reserva o espaço do módulo `site`.
- **Justificativa**: MIT, React 19, dados em JSON (`content`/`root`, slots). **Não valida no
  servidor**: a fase 002 criará esquemas Zod por componente para cumprir a Constituição IV.
  Ainda é 0.x, por isso a versão fixa e as atualizações deliberadas.
- **Alternativas**: registradas na memória do projeto (construtor próprio, GrapesJS).

## R10. Qualidade e ferramentas

- **Decisão**: npm workspaces; TypeScript `strict`; Biome 2 (lint e formatação); Vitest
  (unitários e integração, usando o servidor Hono em memória com `app.request()`); Playwright +
  `@axe-core/playwright` para E2E e acessibilidade (SC-009). O build do servidor usa
  **esbuild**, gerando um único `dist/server.mjs`, e o do frontend usa o
  Vite. O pacote de release é um zip montado por script Node (`scripts/package.mjs`) com
  `dist/`, `setup.mjs`, `scripts/setup/`, `deploy/` e `LICENSES/`, sem `node_modules`, porque
  tudo vai empacotado no bundle.
- **Justificativa**: com um único arquivo empacotado, a instalação não precisa de `npm install`
  no servidor (SC-001).
- **Regra de dependências nativas**: vale para a árvore de **produção** (o que vai para o
  bundle e o release). Ferramentas de desenvolvimento com binário por plataforma (esbuild,
  Biome, Playwright) são aceitas porque não chegam ao servidor; o `check-native-deps`
  verifica só as `dependencies`.
- **Alternativas**: pnpm (mais um pré-requisito para desenvolver); Jest (mais lento, configuração
  ESM mais trabalhosa); tsdown/rolldown (usa addon `.node`, menos maduro que o esbuild).

## R11. Logs

- **Decisão**: logger JSON próprio e mínimo (níveis, campos estruturados, redação de chaves
  sensíveis como `password`, `token` e `cookie`), escrito em `data/logs/app-AAAA-MM-DD.log`
  com rotação diária e retenção de 30 dias, além do stdout (journald/WinSW).
- **Alternativas**: pino (bom, mas traz dependências e transports; pode substituir o próprio
  no futuro sem mudar o contrato).

## R12. Agendador

- **Decisão**: agendador interno com `setTimeout`, recalculado a cada execução a partir do
  horário local configurado. Grava `jobs.lastRun` em `system_settings` para não rodar duas
  vezes no mesmo dia em mudanças de relógio (caso de borda). Jobs desta fase: backup diário,
  retenção de backups, retenção da auditoria (365 dias), limpeza de `auth_login_attempts` e de
  sessões expiradas.
- **Alternativas**: `node-cron` (dependência a mais para 5 jobs); agendador do sistema
  operacional (contrário à decisão de backup embutido).
