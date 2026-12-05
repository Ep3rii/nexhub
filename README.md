<img src="design/marca/01-logo/horizontal/nexhub-logo-horizontal.svg" alt="Nexhub" height="56">

# Nexhub

[![CI](https://github.com/Ep3rii/nexhub/actions/workflows/ci.yml/badge.svg)](https://github.com/Ep3rii/nexhub/actions/workflows/ci.yml)
[![Release](https://img.shields.io/badge/release-0.1.0--alpha.3-orange)](https://github.com/Ep3rii/nexhub/releases)

Portal interno auto-hospedado com painel administrativo e construtor visual de páginas. Substitui o site
WordPress legado.

- Roda com **Node.js 26** e **SQLite embutido** (`node:sqlite`).
- Não tem dependências nativas.
- O mesmo pacote serve para Windows e Linux; Docker é opcional.

> **Estado: alfa.** A versão `0.1.0-alpha.3` serve para testar em ambiente controlado, não para
> produção.

## O que já faz

| Área                           | Pronto                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instalação (US1)               | Assistente `setup.mjs` e modo não interativo; serviço do Windows (WinSW, LocalService) ou systemd; HTTPS nativo (PFX/PEM); `doctor`; imagem Docker opcional |
| Acesso ao painel (US2)         | Login com bloqueio por conta; troca de senha obrigatória e voluntária; faixas de IP para o painel; parâmetros de segurança; recuperação local               |
| Usuários, perfis e áreas (US3) | Contas com senha temporária; perfis com matriz recurso × ação (Nenhum/Próprios/Todos) e restrição por área; delegação limitada ao que quem edita já tem     |
| Backup (US4)                   | Backup cifrado automático e manual, download, envio, restauração com backup de segurança e recuperação após queda; alerta de backup atrasado                |
| Auditoria (US5)                | Consulta somente leitura com filtros, detalhes e exportação em CSV; retenção de 365 dias; delegável pela matriz                                             |
| Site público (US6)             | Página inicial com o nome do site (editável no painel); instalável como app (PWA) e disponível sem rede                                                     |
| Painel                         | Interface em pt-BR, acessível (WCAG 2.2 AA e teclado) e com menu conforme as permissões de cada pessoa                                                      |

Próxima etapa: validação completa da especificação 001 em servidores Windows e Linux. Veja o
[roteiro](#roteiro).

## Requisitos

- **Node.js 26 LTS** instalado para todos os usuários.
- Windows Server 2019+ ou Linux com systemd (x64 ou arm64). Docker é alternativa às duas.
- Uma porta livre. HTTPS precisa de um certificado (PFX ou PEM) ou de um proxy na frente.

## Instalar

1. Baixe `nexhub-<versão>.zip` nas [releases](https://github.com/Ep3rii/nexhub/releases).
   Confira o arquivo com o `.sha256` publicado junto.
2. Extraia fora de pastas de perfil:
   - Windows: `C:\Nexhub` (a conta do serviço não lê `C:\Users\...`);
   - Linux: `/opt/nexhub`.
3. Na pasta extraída, como **Administrador** (Windows) ou **root** (Linux):

   ```sh
   node setup.mjs
   ```

O assistente pergunta:

- o nome do site e a porta;
- o transporte: HTTPS com certificado próprio, atrás de proxy, ou HTTP só para testes;
- o endereço público;
- o administrador;
- a **senha de backup**. Guarde-a: sem ela nenhum backup pode ser restaurado.

Depois, ele registra o serviço com início automático e reinício em caso de falha. O painel fica em
`<endereço>/#/admin`.

| Comando                                                          | Para quê                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `node setup.mjs`                                                 | Instala ou, se já instalado, só atualiza o banco e o serviço (idempotente)   |
| `node setup.mjs install --update-tls --tls-pfx=...`              | Troca o certificado ou passa uma instalação HTTP para HTTPS                  |
| `node setup.mjs service install\|uninstall\|start\|stop\|status` | Controla o serviço (`uninstall` preserva os dados)                           |
| `node setup.mjs doctor`                                          | Diagnóstico de Node, porta, certificado, permissões, disco e serviço         |
| `node setup.mjs reset-ip-ranges`                                 | Recuperação: volta as faixas de acesso ao painel às redes privadas           |
| `node setup.mjs reset-admin-password --user=...`                 | Recuperação: senha temporária para um administrador (troca no próximo login) |

Mais detalhes:

- Modo não interativo e demais opções: [quickstart](specs/001-platform-foundation/quickstart.md) e
  [contracts/cli.md](specs/001-platform-foundation/contracts/cli.md).
- Docker: [deploy/docker/README.md](deploy/docker/README.md).

### Primeiros passos no painel

1. Entre com o administrador criado na instalação.
2. Em **Configurações**, revise:
   - as faixas de IP que podem abrir o painel;
   - os parâmetros de senha e de bloqueio.
3. Em **Áreas**, cadastre os setores (ex.: RH, Comunicação).
4. Em **Perfis e permissões**, crie os perfis e marque na matriz o que cada um pode fazer.
5. Em **Usuários**, cadastre as pessoas. Cada uma troca a senha no primeiro acesso.

## Operar

### Onde ficam as coisas

| Caminho (na pasta da instalação) | Conteúdo                                                                           |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| `.env`                           | Configuração e segredos da instalação (porta, transporte, chaves). Não compartilhe |
| `data/db/`                       | Banco de dados (SQLite)                                                            |
| `data/uploads/`                  | Arquivos enviados                                                                  |
| `data/backups/`                  | Backups (`.nxbk`, cifrados)                                                        |
| `data/logs/`                     | Logs do servidor (JSON, um arquivo por dia)                                        |
| `LICENSES/`                      | Avisos e licenças de componentes de terceiros                                      |

`data/` e `.env` ficam restritos à conta do serviço. O `doctor` confere as permissões.

### Backup e restauração

Tudo pelo painel, em **Backups** (só administradores):

- **Automático:** todo dia no horário configurado (padrão 02:00), guardado por 14 dias (ajustável).
  O painel avisa se o último automático falhou ou se não há backup há mais de 2 dias.
- **Manual:** "Gerar backup agora". O site continua no ar durante o backup.
- **Guarde uma cópia fora do servidor:** "Baixar" salva o arquivo `.nxbk`. Ele é cifrado e só abre
  com a senha de backup.
- **Restaurar:** escolha o backup, digite `RESTAURAR` e a senha de backup. Antes, o sistema gera um
  backup de segurança do estado atual. O site fica alguns instantes em manutenção e todos precisam
  entrar de novo. Uma restauração interrompida (queda de energia) é concluída ou desfeita sozinha
  na próxima inicialização.
- **Backup de outro servidor:** "Enviar arquivo" e restaurar. Ele aparece como **não verificado**
  e pede uma confirmação a mais; use só arquivos de origem conhecida.
- **Senha de backup:** pode ser trocada no painel (exige a atual). **Sem ela, nenhum backup pode
  ser restaurado**, nem por quem administra o servidor.

### Atualizar para uma versão nova

O procedimento de atualização entre versões ainda está sendo definido (versões alfa). Até lá:
gere um backup manual, **baixe** o arquivo e guarde-o fora do servidor antes de qualquer troca de
versão.

### Solução de problemas

| Sintoma                                            | O que fazer                                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| O serviço não sobe                                 | `node setup.mjs doctor` (Node, porta, certificado, permissões, disco); veja `data/logs/`       |
| "Não foi possível acessar o painel" (faixas de IP) | No servidor: `node setup.mjs reset-ip-ranges` (volta às redes privadas)                        |
| Ninguém consegue entrar como administrador         | No servidor: `node setup.mjs reset-admin-password --user=<usuário>` (senha temporária)         |
| Conta bloqueada por tentativas erradas             | Espere o tempo do bloqueio (Configurações → Segurança) ou redefina a senha da pessoa           |
| Aviso de "conexão sem criptografia" no painel      | Ative HTTPS: `node setup.mjs install --update-tls --tls-pfx=...` ou coloque um proxy com HTTPS |
| Alerta de backup atrasado ou falho                 | Gere um backup manual; confira o espaço em disco (`doctor`) e o log do horário do backup       |
| Erro com "código de referência" na tela            | Procure o código em `data/logs/` (campo `ref`) para ver o detalhe técnico                      |

Os comandos de recuperação só rodam no próprio servidor e ficam registrados na auditoria.

## Desenvolver

```sh
npm ci
npx playwright install chromium   # só na primeira vez, para os testes no navegador
npm run dev       # servidor (8020) + Vite (5173); na 1ª vez imprime a senha do admin de dev
npm run check     # tipos + Biome + testes (Vitest)
npm run build && npm run test:e2e   # painel no navegador contra o build instalado (Playwright)
npm run test:a11y                   # axe (WCAG 2.2 AA) e teclado no painel e no site público
npm run package   # release/nexhub-<versão>.zip
```

| Pasta             | Conteúdo                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `apps/server`     | API (Hono + Zod), núcleo (módulos, migrações, sessão, CSRF, auditoria, jobs) e módulos       |
| `apps/web`        | Painel e site (React + Vite + Tailwind, componentes Radix)                                   |
| `packages/shared` | Esquemas Zod e tipos compartilhados entre servidor e navegador                               |
| `scripts`         | `setup.mjs` (instalação, serviço, doctor, recuperação), empacotamento e verificações         |
| `deploy`          | Arquivos de serviço do Windows e do Linux e a imagem Docker                                  |
| `design/marca`    | Pacote de marca (logos, ícones, telas, guia) — fonte oficial da identidade visual            |
| `specs`           | Especificações no fluxo [spec-kit](https://github.com/github/spec-kit): spec, plano, tarefas |

Arquitetura, contrato de módulo e como criar um módulo: [docs/arquitetura.md](docs/arquitetura.md).

O trabalho segue o spec-kit: cada etapa tem especificação, plano e tarefas em `specs/`, e a
constituição do projeto fica em `.specify/memory/constitution.md`.

### Identidade visual

O pacote de marca fica em [design/marca](design/marca/LEIAME.md) (cores, tipografia e usos no
guia). No código:

- cores em `apps/web/src/styles/index.css`: escala `brand-*` (Índigo → Navy) e `ink-*` (neutros);
- fonte Inter, servida pelo próprio servidor (`@fontsource-variable/inter`);
- logos em `apps/web/src/ui/Brand.tsx`;
- ícones do navegador e do PWA gerados a partir do pacote com `node scripts/brand-icons.mjs`
  (usa o Chromium do Playwright; os arquivos gerados ficam no repositório).

### CI e merge automático

O CI roda em cada push, em qualquer branch (um commit novo cancela a execução anterior da mesma
branch; na `main`, todas terminam):

- `check` no Ubuntu e no Windows, em paralelo;
- depois do `check` do Ubuntu: testes E2E e de acessibilidade, o pacote e a instalação dele,
  inclusive como serviço do Windows e em Docker.

Os seis checks são obrigatórios para o merge na `main`; a branch não precisa estar atualizada
com a `main`.

**Merge automático** ([auto-merge.yml](.github/workflows/auto-merge.yml)): a cada push numa
branch, um PR para a `main` é aberto (se ainda não houver) com o auto-merge ligado, e o GitHub
integra sozinho quando os seis checks passam. Vale também para os PRs do Dependabot, que esperam
7 dias antes de propor uma versão nova. Ficam de fora:

- PR em rascunho ou com o rótulo `no-automerge`;
- branches com o prefixo `wip/` (não viram PR).

A branch continua existindo depois do merge (o próximo push abre um PR novo). O workflow usa o
secret `AUTOMERGE_TOKEN`: token fine-grained só deste repositório, com Contents, Pull requests e
Workflows em leitura e escrita, cadastrado em Actions e em Dependabot.

Para contribuir, siga o modelo de PR do repositório.

## Releases

1. Atualize a versão: `npm version <versão> --no-git-tag-version --workspaces --include-workspace-root`.
2. Mova as notas de "Não lançado" para a seção da versão no [CHANGELOG](CHANGELOG.md).
3. Faça o commit, crie a tag `v<versão>` e envie a tag.

O workflow [release.yml](.github/workflows/release.yml) então:

1. roda o CI inteiro;
2. confere que a tag bate com o `package.json` e com o CHANGELOG;
3. publica o zip e o `.sha256`.

Versões com sufixo (`-alpha`, `-beta`, `-rc`) saem como pré-release.

## Roteiro

| Spec | Conteúdo                                                                                      | Situação        |
| ---- | --------------------------------------------------------------------------------------------- | --------------- |
| 001  | Fundação: instalação, serviço, login, usuários e perfis, backup, auditoria, site mínimo/PWA   | US1–US6 prontas |
| 002  | Construtor visual (editor próprio) e site público com várias páginas, menu e cabeçalho/rodapé | Planejada       |
| 003  | Notícias (grade e destaque)                                                                   | Planejada       |
| 004  | Aniversariantes e datas comemorativas                                                         | Planejada       |
| 005  | Biblioteca de mídia e tutoriais                                                               | Planejada       |

## Segurança e licença

Para reportar uma vulnerabilidade, veja o [SECURITY.md](SECURITY.md). O histórico de versões
está no [CHANGELOG.md](CHANGELOG.md).

Software proprietário, todos os direitos reservados; o uso depende de autorização dos mantenedores
(veja o [LICENSE](LICENSE)).
Os avisos e licenças dos componentes de terceiros vão no pacote, na pasta `LICENSES/` (índice em
`LICENSES/LEIA-ME.txt`), e na imagem Docker, em `dist/LICENSES/`.
