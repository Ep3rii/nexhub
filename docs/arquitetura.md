# Arquitetura

Para quem vai mexer no código: como o servidor e o painel se organizam, o contrato que todo
módulo segue e o passo a passo para criar um módulo novo. As decisões e os porquês estão na
[especificação 001](../specs/001-platform-foundation/) (plano, pesquisa e contratos).

## Visão geral

```text
navegador ──► Hono (apps/server)
              ├── /api/v1/*   rotas dos módulos (JSON, Zod)
              └── /*          build do Vite (apps/web): site público #/ e painel #/admin
```

- **Um processo Node.js 26**, um banco **SQLite** (`node:sqlite`) e uma pasta `data/`. Sem
  dependências nativas: o mesmo pacote roda no Windows e no Linux.
- **Monorepo npm** com três workspaces:
  - `apps/server`: o núcleo e os módulos;
  - `apps/web`: o painel e o site;
  - `packages/shared`: os esquemas Zod, os tipos e os textos pt-BR, usados pelos dois lados.
- O servidor vira um único `dist/server.mjs` (esbuild); o web vira `dist/public/` (Vite).

## Núcleo (`apps/server/src/core`)

O núcleo não conhece nenhum módulo específico, só o contrato (Constituição III). A lista de
módulos, em ordem de boot, é montada em `apps/server/src/modules/index.ts`.

### Sequência de boot (`main.ts`, `core/modules/registry.ts`)

1. **Recuperação do journal de restauração** (`core/db/restore-journal.ts`), só com operações de
   arquivo e antes de abrir o banco: conclui ou desfaz uma restauração interrompida.
2. **Banco:** abre o `DbHandle`. Os módulos sempre chamam `ctx.db.get()` e nunca guardam a
   conexão, porque a restauração fecha e reabre o banco.
3. **`bootCore`**, para cada módulo e nesta ordem:
   1. migrações;
   2. serviços (`ctx.service(nome)`);
   3. providers;
   4. `onBoot`;
   5. rotas;
   6. jobs.
4. **Servidor HTTP/HTTPS**, depois o **agendador de jobs** (ligado à plataforma para poder ser
   pausado na restauração).

### Pipeline de cada requisição (`core/http/app.ts`)

1. **id da requisição:** gera o `ref` que aparece nos erros e nos logs.
2. **cabeçalhos de segurança:** CSP com nonce, HSTS quando há HTTPS, entre outros.
3. **manutenção:** responde `503` durante a restauração (menos rotas com `duringMaintenance`, como o health) e conta as requisições em andamento até o fim do corpo da resposta; ao entrar em manutenção, downloads e exportações abertos são cancelados.
4. **IP do cliente:** só confia em proxies declarados.
5. **faixas de IP:** valem para toda a API, menos as rotas declaradas com `ipRestricted: false` (site público e health).
6. **sessão e CSRF:** inclui a verificação de `Origin`.
7. **acesso declarado pela rota:** checado antes do handler, com a recusa auditada.
8. **erros:** saem como `{ code, reason?, message, fields?, ref }`, com o detalhe técnico só no log.

### Peças que os módulos usam (`CoreContext`)

| Peça                        | Para quê                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| `db`                        | `get()` a cada uso; `transaction(db, fn)` em `core/db/connection.ts`                       |
| `config`, `logger`, `clock` | configuração validada, log JSON (com `ref`), relógio injetável nos testes                  |
| `audit.record(evento)`      | trilha de auditoria; o resumo passa por um filtro que nunca grava senhas, tokens ou chaves |
| `authz`                     | `check` (lança `403` auditado) e `filter` (restrição de alcance e área para o `WHERE`)     |
| `resources`                 | registro dos recursos declarados pelos módulos (a matriz de permissões do painel)          |
| `service<T>(nome)`          | serviço de outro módulo, tipado pelas interfaces de `modules/service-contracts.ts`         |
| `maintenance`               | modo manutenção e espera pelas requisições em andamento (`platform.quiesce` reúne tudo)    |
| `platform`                  | visão de todos os módulos, `backup.paths` e pausa dos jobs (usada pelo backup)             |

## Contrato de módulo

Definido em `core/modules/types.ts` (`ServerModule`) e descrito em
[contracts/module-contract.md](../specs/001-platform-foundation/contracts/module-contract.md).

```ts
interface ServerModule {
  name: string; // minúsculas; prefixo dos recursos ("noticias.itens")
  migrations: Migration[]; // sequenciais a partir de 1, cada uma na própria transação
  resources?: ResourceDefinition[]; // entram na matriz de permissões
  services?(ctx): object; // exposto a outros módulos via ctx.service(name)
  providers?(ctx): Partial<CoreProviders>;
  onBoot?(ctx): void | Promise<void>;
  routes?(router, ctx): void; // toda rota declara `access`
  jobs?(ctx): JobDefinition[]; // diários, "HH:MM" local
  backup?: {
    paths?: string[]; // pastas em data/ que entram no backup
    onRestore?(staged, current, { snapshotAt }): void; // leva do banco atual o que deve sobreviver
  };
}
```

### Regras

- **Um módulo nunca importa o código de outro.** O que precisa de outro módulo vem por
  `ctx.service<Interface>(nome)`, com a interface em `modules/service-contracts.ts` (só tipos).
- **Sem FKs entre tabelas de módulos diferentes.** Cada módulo é dono das próprias tabelas.
- **Toda rota declara exatamente um acesso:**
  - `{ public: true }`;
  - `{ authenticated: true }`;
  - `{ adminOnly: true }`;
  - `{ resource, action }`, que é a forma delegável pela matriz.

  Toda rota também precisa de uma fixture de teste em `apps/server/test/fixtures/routes.ts`
  (chave `"MÉTODO /caminho"`; os grupos por módulo ficam em `test/fixtures/routes-<módulo>.ts`),
  fora do pacote de produção. A varredura `apps/server/test/authz-sweep.test.ts` chama cada rota
  sem sessão, sem permissão, com permissão e como administrador, e falha se uma rota registrada
  não tiver fixture ou se sobrar fixture de uma rota que não existe mais.
- **Alteração administrativa é auditada** com um resumo do que mudou (`{ campo: { de, para } }`).
  O teste `apps/server/test/audit-coverage.test.ts` confere um evento por ação.
- **Escrita concorrente usa `version`:** valor divergente responde `409 conflict/version_mismatch`.
- **Textos para o usuário em pt-BR.** As mensagens padrão de validação já vêm em português
  (`packages/shared/src/i18n/pt-BR.ts`).

### Permissões

Cada recurso declara as ações (`view`, `create`, `edit`, `delete`, `publish`). Também declara se
tem dono (`ownable`: o alcance "Próprios" vale) e se é separado por área (`areaScoped`).

Na listagem, o repositório aplica `ctx.authz.filter(...)` no `WHERE`. Na alteração de um item, o
serviço confere o alcance com o mesmo filtro.

`adminOnly: true` tira o recurso da matriz: só o perfil Administrador acessa.

## Como criar um módulo

Exemplo: um módulo `avisos` com uma lista simples.

1. **Esquemas** em `packages/shared/src/schemas/avisos.ts` (Zod, com mensagens em pt-BR quando o
   padrão não servir), exportados em `packages/shared/src/index.ts`.
2. **Pasta** `apps/server/src/modules/avisos/` com:
   - `migrations/001.ts`: `CREATE TABLE avisos_itens (...) STRICT`, com o prefixo do módulo;
   - `repo.ts`: consultas, sempre com `ctx.db.get()`;
   - `service.ts`: regras de negócio, validação de alcance e controle de versão;
   - `routes.ts`: rotas com `access`, `readJson(c, schema)` e auditoria;
   - `index.ts`: o `ServerModule`:

     ```ts
     export const avisosModule: ServerModule = {
       name: "avisos",
       migrations: [m001],
       resources: [{
         id: "avisos.itens", label: "Avisos",
         actions: ["view", "create", "edit", "delete"],
         ownable: true, areaScoped: true, adminOnly: false,
         defaultGrants: {
           editor: [{ action: "view", scope: "all" }, { action: "edit", scope: "all" }],
           author: [{ action: "view", scope: "all" }, { action: "create", scope: "all" }],
         },
       }],
       routes: (r, ctx) => avisosRoutes(r, ctx),
     };
     ```

3. **Registro:** acrescente o módulo em `productModules()` (`apps/server/src/modules/index.ts`). Em
   instalações existentes, o recurso novo é sincronizado no boot e os `defaultGrants` são aplicados
   uma única vez aos perfis de exemplo.
4. **Arquivos enviados:** se o módulo guarda arquivos, declare `backup: { paths: ["avisos"] }`. A
   pasta `data/avisos/` passa a entrar no backup e a ser trocada na restauração.
5. **Tela do painel** em `apps/web/src/admin/modules/avisos/`, registrada em `MODULE_SCREENS`
   (`apps/web/src/admin/modules/index.ts`) com `requires: { resource: "avisos.itens", action:
   "view" }`. Ela é carregada sob demanda e o menu aparece só para quem tem a permissão.
6. **Testes:**
   - rotas e regras (`*.test.ts` com `createTestApp`);
   - a fixture de cada rota em `apps/server/test/fixtures/routes-avisos.ts`, incluída em
     `test/fixtures/routes.ts` (a varredura cobra);
   - a ação nova em `audit-coverage.test.ts`;
   - a tela em `*.test.tsx` (`test-utils.tsx`);
   - a tela na suíte de acessibilidade (`apps/server/test/a11y/admin.spec.ts`).

## Navegador (`apps/web`)

- **Rotas por hash:** `#/` é o site público e `#/admin…` é o painel. O painel é um `import()`
  dinâmico e nunca entra no site público:
  - uma regra do Biome impede que `src/public` importe `src/admin`;
  - o build falha se o casco público carregar algo de `src/admin`;
  - o teste `apps/web/test/bundle.test.ts` confere isso.
- **PWA:** service worker próprio (`apps/web/pwa/`):
  - o pré-cache tem só o casco público;
  - `/api` nunca é cacheada;
  - o manifest é servido pelo servidor com o nome atual do site.
- **Cliente da API** (`src/admin/api/client.ts`):
  - envia o CSRF;
  - converte erros em `ApiError` com mensagem pt-BR e `ref`;
  - trata sessão expirada, troca de senha obrigatória e manutenção.
- **Componentes de UI** (`src/ui/`) sobre a Radix:
  - acessíveis e com foco gerenciado nos diálogos;
  - sem `unsafe-inline`: os estilos dinâmicos usam o nonce da CSP.

## Backup e restauração

Os detalhes estão em [contracts/backup-format.md](../specs/001-platform-foundation/contracts/backup-format.md).

**Formato e cifragem:**

- O backup é um tar com manifesto, comprimido e cifrado com STREAM (AES-256-GCM).
- A chave de cada arquivo vem de X25519 com a chave pública da instalação, então gerar um backup
  não exige a senha. A chave privada fica cifrada com a senha de backup.
- Cada arquivo é assinado (Ed25519) pela instalação, para separar backups "verificados" dos
  "não verificados".

**Passos da restauração:**

1. Verifica o arquivo, a senha e a assinatura antes de mudar qualquer coisa.
2. Extrai o conteúdo com o site no ar.
3. Entra em manutenção.
4. Gera um backup de segurança do estado atual.
5. Prepara o banco restaurado: migrações, higiene do esquema e ganchos `onRestore`.
6. Troca as pastas sob um journal.

Uma queda em qualquer ponto é concluída ou desfeita no boot seguinte.

A revisão de segurança dessa parte está registrada em
[checklists/crypto-review.md](../specs/001-platform-foundation/checklists/crypto-review.md).
