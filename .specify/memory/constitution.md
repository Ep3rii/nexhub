<!--
Sync Impact Report
- Version: 1.0.3 → 1.1.0 (MINOR, alteração material de uma exigência; nenhum princípio é removido
  nem redefinido). Publicada primeiro como 1.0.4 (PATCH) e reclassificada no mesmo dia, na 2ª
  análise da especificação 002: trocar a ferramenta exigida não é um simples esclarecimento.
- Princípio IV e Restrições Técnicas: o construtor visual deixa de ser o Puck e passa a ser um
  editor próprio sobre `@dnd-kit` (decisão D1 da especificação 002, 2026-12-04, após protótipos
  medidos sob a CSP real: o Puck exigia contornos internos para respeitar a CSP e não tinha
  arrastar pelo teclado).
- Governança: o versionamento passa a dizer que alteração material de uma exigência também é
  MINOR.
- Impacto: código nenhum (o Puck nunca foi instalado; a especificação 002 ainda não foi
  implementada); templates sem impacto.
- Histórico: 1.0.2 → 1.0.3 (PATCH, renomeação; nenhum princípio muda)
- Título da constituição e variáveis de ambiente com o prefixo `NEXHUB_` (ex.:
  `NEXHUB_TRUSTED_PROXIES` no princípio II).
- Histórico: 1.0.1 → 1.0.2 (PATCH) — snapshot de backup aceita `VACUUM INTO` ou a API online
  `backup()` do SQLite.
- Impacto da 1.0.3: templates sem impacto; código da especificação 001 (fundação da plataforma)
  com o rename aplicado ao código, à CLI (`setup.mjs`) e ao Docker.
-->
# Nexhub Constitution

## Core Principles

### I. Segurança por Padrão (NÃO-NEGOCIÁVEL)

- Toda rota da API que altera estado ou lê dados não públicos MUST verificar sessão
  e permissão no servidor. A rota de interface `#/admin` não é uma fronteira de segurança.
- Senhas MUST usar `scrypt` (`node:crypto`) com sal individual; sessões MUST ficar no
  servidor, com cookie `HttpOnly`, `Secure` (quando em HTTPS) e `SameSite=Strict`.
- Requisições que alteram estado MUST validar um token CSRF; o login MUST ter limite de
  tentativas e bloqueio temporário.
- Toda entrada MUST ser validada por esquema (ex.: Zod) na fronteira da API; SQL MUST usar
  apenas consultas parametrizadas.
- HTML de conteúdo rico MUST ser sanitizado no servidor ao salvar e no cliente ao exibir.
- Uploads MUST passar por lista de tipos permitidos verificada pelos bytes iniciais
  (magic bytes), nunca só pela extensão; SVG e executáveis são proibidos.
- Respostas MUST enviar cabeçalhos de segurança (CSP restritiva, `X-Content-Type-Options`,
  `Referrer-Policy`, `frame-ancestors`); endpoints públicos MUST expor o mínimo de dados
  (ex.: aniversariantes retornam só nome).
- Segredos MUST vir do `.env` gerado na instalação e nunca ser versionados.

Justificativa: o sistema anterior rodava em HTTP puro e dependia de plugins de terceiros;
segurança é o requisito explícito do produto.

### II. Instalação Mínima e Portável

- O único pré-requisito em produção MUST ser o Node.js 26 LTS; o banco MUST ser o SQLite
  embutido (`node:sqlite`).
- Dependências com binários nativos (ex.: `better-sqlite3`, `sharp`, `argon2`) são
  proibidas: o mesmo pacote MUST rodar sem alteração em Windows e Linux.
- A instalação MUST ser um comando único (`node setup.mjs`) que gera segredos, cria o
  administrador inicial e registra o serviço (WinSW no Windows, systemd no Linux). Um
  Dockerfile é opcional e não pode ser o único caminho.
- HTTPS MUST ser suportado nativamente (certificado PFX/PEM via `.env`) e atrás de proxy
  reverso (`NEXHUB_TRUSTED_PROXIES`).
- Backup MUST ser embutido: snapshot consistente do SQLite (`VACUUM INTO` ou a API online
  `backup()`) mais arquivo
  dos uploads, com retenção configurável e restauração pelo painel.
- Todos os dados mutáveis MUST ficar em um único diretório `data/` configurável.

### III. Arquitetura Modular

- O código MUST ser organizado em módulos de domínio verticais (ex.: `news`, `people`,
  `calendar`, `media`, `access`, `site`, `backup`), cada um com esquema de dados, migrações,
  repositório, serviço, rotas, telas de admin e widgets públicos próprios.
- O núcleo (`core`: http, db, auth, config, logging) MUST NOT importar módulos de domínio;
  módulos se registram no núcleo por um contrato explícito.
- Módulos MUST se comunicar apenas por suas interfaces públicas (serviços/contratos
  tipados), nunca acessando tabelas uns dos outros.
- Contratos compartilhados entre servidor e cliente (tipos e esquemas de validação) MUST
  ficar em um pacote `shared` único, como fonte da verdade.
- Migrações de banco MUST ser versionadas, idempotentes e executadas no boot.

### IV. Construção Visual Orientada a Componentes

- O site público MUST ser montado pelo construtor visual do painel (editor próprio sobre
  `@dnd-kit`); nenhum conteúdo
  institucional (links, departamentos, contatos, destaques) fica fixo no código.
- Cada bloco do construtor MUST ser um componente React tipado, com esquema de campos e
  versão; o mesmo componente renderiza no editor e no site público.
- O JSON das páginas MUST ser validado no servidor contra a lista de componentes
  registrados antes de ser salvo; componentes desconhecidos são rejeitados.
- Páginas MUST ter rascunho, publicação e histórico de versões com restauração.
- O painel MUST ser acessível apenas por `#/admin`; o site público MUST NOT carregar o
  código do editor (divisão de bundle).

### V. Qualidade Verificável

- TypeScript em modo `strict` em todo o código; nenhum `any` sem justificativa comentada.
- Serviços de domínio MUST ter testes unitários (Vitest); toda rota protegida MUST ter teste
  de autorização (sem sessão, sem permissão, com permissão).
- Lint e formatação via Biome; `typecheck`, `lint`, `test` e `build` MUST passar antes de
  qualquer merge.
- Logs MUST ser estruturados (JSON) e nunca conter senhas, tokens ou dados pessoais além
  do necessário.

### VI. Simplicidade e Independência

- O projeto MUST NOT reutilizar código, nomes, prefixos ou esquemas do WordPress legado;
  o legado serve apenas como referência funcional.
- Cada dependência nova MUST ser justificada no plano (o que resolve, alternativa nativa
  considerada, manutenção ativa, licença compatível).
- Preferir APIs nativas do Node e da plataforma web; não construir o que não está
  especificado (YAGNI).

### VII. Acessível e em pt-BR

- Interface pública e painel MUST atender WCAG 2.2 AA: navegação por teclado, foco
  visível, contraste, rótulos e `prefers-reduced-motion`.
- Textos da interface, mensagens de erro e documentação para o usuário MUST estar em
  português do Brasil; datas e números no formato pt-BR.
- O site público MUST ser responsivo e instalável como PWA, com cache offline das notícias.

## Restrições Técnicas

- Runtime: Node.js 26 LTS; módulos ES; TypeScript.
- Servidor HTTP: framework leve e sem binários nativos (Hono ou Fastify, a definir no plano).
- Banco: SQLite via `node:sqlite`, modo WAL, chaves estrangeiras ativas.
- Frontend: React 19, Vite, Tailwind CSS 4, roteamento por hash (`#/` público, `#/admin`
  painel), PWA.
- Construtor visual: editor próprio sobre `@dnd-kit` (licença MIT), sem exceção à CSP.
- Porta padrão: 8020. Diretório de dados: `data/` (banco, uploads, backups, logs).
- Sistemas suportados: Windows Server 2019+ e Linux x64/arm64 com systemd.

## Fluxo de Desenvolvimento

- Fluxo Spec Kit: `/speckit-specify` → `/speckit-clarify` → `/speckit-plan` →
  `/speckit-tasks` → `/speckit-analyze` → `/speckit-implement`.
- Dúvidas de produto MUST ser levadas ao responsável pelo projeto antes da decisão;
  decisões tomadas são registradas na especificação ou no plano.
- Cada funcionalidade é desenvolvida em branch própria, com commits pequenos e mensagens
  no padrão Conventional Commits.
- O plano de cada funcionalidade MUST conter a verificação desta constituição
  (Constitution Check) e justificar qualquer exceção na tabela de complexidade.

## Governance

- Esta constituição prevalece sobre outras práticas do projeto.
- Emendas exigem: proposta escrita, aprovação do responsável pelo projeto, atualização da
  versão e do Sync Impact Report, e plano de migração quando houver impacto em código.
- Versionamento semântico: MAJOR para remoção ou redefinição de princípio; MINOR para
  princípio ou seção novos ou alteração material de uma exigência; PATCH para esclarecimentos.
- Toda revisão de código MUST verificar conformidade com os princípios I a VII.

**Version**: 1.1.0 | **Ratified**: 2026-12-02 | **Last Amended**: 2026-12-04
