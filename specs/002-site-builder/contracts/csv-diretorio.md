# Contrato: CSV do Diretório (FR-027a)

Importação e exportação de departamentos e sistemas. As rotas estão em [api.md](api.md)
(`/directory/sample.csv`, `/directory/export.csv`, `/directory/import/preview` e
`/directory/import/commit`), e as decisões em [../research.md](../research.md) (R18). Cada
arquivo tem **um tipo só**: `kind=departments` ou `kind=systems`.

## Formato

| Item | Regra |
|---|---|
| Codificação | UTF-8. A exportação grava BOM (`EF BB BF`) para o Excel reconhecer. A importação aceita com ou sem BOM. Bytes inválidos em UTF-8 recusam o arquivo inteiro (`TextDecoder` com `fatal: true`) com a mensagem "Salve a planilha como 'CSV UTF-8 (delimitado por vírgulas)'". |
| Bytes iniciais | Conferidos antes de ler (Constituição I, uploads pelos bytes iniciais): o arquivo MUST ser texto. BOM UTF-8 opcional; depois dele, os primeiros 8 KiB e o arquivo inteiro não podem ter o byte NUL nem caracteres de controle fora de TAB, CR e LF; assinaturas binárias conhecidas no início (`PK\x03\x04` de xlsx/zip, `%PDF`, `MZ`, `\xD0\xCF\x11\xE0` do xls antigo, `\x89PNG`, `\xFF\xD8\xFF`) recusam o arquivo inteiro (`422 unprocessable/csv_invalid`) com a mensagem "O arquivo não é um CSV de texto. Salve a planilha como 'CSV UTF-8 (delimitado por vírgulas)'." |
| Separador | `;`. Um cabeçalho sem `;` e com `,` recusa o arquivo com uma mensagem que explica o separador. |
| Aspas | RFC 4180: um campo com `;`, `"` ou quebra de linha vai entre aspas, e `"` dentro dele vira `""`. |
| Quebra de linha | A exportação usa CRLF. A importação aceita CRLF e LF. Quebra de linha dentro de um campo entre aspas é lida, mas recusa a linha: nenhum campo do diretório aceita várias linhas. |
| Cabeçalho | Obrigatório, na primeira linha. Os nomes são comparados sem diferenciar maiúsculas, acentos e espaços nas pontas. A ordem das colunas é livre. |
| Linhas em branco | Ignoradas, sem contar no limite. |
| Limites | Até 2 MiB e até 2.000 linhas de dados. Acima disso, `413 payload_too_large/csv_too_large`, sem pré-visualização. |
| Números de linha | Contados como no Excel: o cabeçalho é a linha 1. |

## Colunas — departamentos (`kind=departments`)

| Coluna | Obrigatória | Campo | Regras |
|---|---|---|---|
| `sigla` | sim | `acronym` | **chave**; 1–20; letras, números, `-`, `.`, `/`; casada sem diferenciar maiúsculas |
| `nome` | sim | `name` | 1–120 |
| `sigla_superior` | não | `parent_id` | sigla de um departamento existente **ou** de outra linha do mesmo arquivo; vazio = sem superior; ciclo recusa as linhas envolvidas |
| `categoria` | não | `category_id` | nome da categoria (tipo departamento), casado sem diferenciar maiúsculas; se não existe, **é criada** e aparece em `categoriesToCreate`; vazio = sem categoria |
| `telefone` | não | `phone` | até 40; `[+0-9 ()-]` |
| `ramal` | não | `extension` | até 20; dígitos, espaço, `/`, `,` e `-` |
| `email` | não | `email` | e-mail válido, até 254 |
| `local` | não | `location` | até 200 |
| `horario` | não | `hours` | até 200 |
| `responsavel` | não | `manager` | até 120 |
| `ordem` | não | `position` | inteiro 0–9999; vazio = 0 ao criar, mantém ao atualizar |
| `ativo` | não | `active` | `sim` \| `não` \| `nao` (sem diferenciar maiúsculas); vazio = `sim` ao criar, mantém ao atualizar |

A área de permissão vinculada (FR-027) **não** vai no CSV. Ela é definida no painel, e a
importação nunca a altera.

## Colunas — sistemas (`kind=systems`)

| Coluna | Obrigatória | Campo | Regras |
|---|---|---|---|
| `nome` | sim | `name` | **chave**; 1–120; casado sem diferenciar maiúsculas |
| `endereco` | sim | `url` | `http://` ou `https://` (`linkSchema` `url`); até 2.048 |
| `categoria` | não | `category_id` | como em departamentos, com o tipo sistema |
| `descricao` | não | `description` | até 500 |
| `sigla_departamento` | não | `department_id` | sigla de um departamento **existente**; desconhecida recusa a linha |
| `tipo` | não | `internal` | `interno` \| `externo`; vazio = `interno` ao criar, mantém ao atualizar |
| `ordem` | não | `position` | como em departamentos |
| `ativo` | não | `active` | como em departamentos |

## Regras de casamento e do plano

1. Cada linha é limpa (espaços nas pontas e NFC, menos o `endereco`, que não é normalizado em NFC) e
   **um** `'` inicial é retirado quando, depois dele e de outros `'`, vem `= + - @` (desfaz a
   proteção da exportação). Depois a linha é validada com o **mesmo esquema
   Zod** do formulário do painel.
2. A linha casa com um item existente pela chave: `sigla` nos departamentos e `nome` nos
   sistemas.
   - Se não casa, a ação é `create`.
   - Se casa e algum campo muda, a ação é `update`, com a lista `changes`.
   - Se casa e nada muda, a ação é `unchanged`.
3. **Colunas ausentes** do cabeçalho não são tocadas na atualização. **Células vazias** em
   colunas presentes limpam o campo opcional, exceto `ordem`, `ativo` e `tipo`, que mantêm o
   valor atual.
4. **Chave repetida** no mesmo arquivo: todas as ocorrências são recusadas ("sigla repetida nas
   linhas 4 e 9").
5. `sigla_superior` é resolvida depois de todas as linhas. Se aponta para uma linha recusada, a
   linha dependente também é recusada, com o motivo.
6. **Nunca apaga** itens que não estão no arquivo (FR-027a).
7. **Cabeçalho inválido** recusa o arquivo inteiro com `422 unprocessable/csv_invalid` e
   `fields`:
   - coluna obrigatória ausente;
   - coluna desconhecida;
   - coluna repetida.
8. **`planHash`**: SHA-256 da lista ordenada de `{ linha, ação, chave, valores normalizados, mudanças }`,
   mais as categorias a criar e o `version` atual de cada item que vai ser atualizado.

   Na confirmação, o servidor recalcula. Se outra pessoa alterou um desses itens no intervalo, ou
   o arquivo mudou, a resposta é `409 conflict/plan_changed` e é preciso pré-visualizar de novo.
9. **Confirmação**: grava as categorias novas, as criações e as atualizações numa única
   transação (`BEGIN IMMEDIATE`). Se qualquer passo falha, nada muda. As linhas recusadas são
   ignoradas.
10. **Permissão** (a mesma regra na pré-visualização e na confirmação):
    - as duas rotas declaram `directory.entries: view`;
    - depois de montar o plano, o serviço exige `create` se há criações (inclusive categorias
      novas) e `edit` se há atualizações, chamando `ctx.authz.check(session,
      "directory.entries", "create" | "edit")`;
    - um plano só com linhas `unchanged` e recusadas não exige mais nada além de `view`;
    - recusa: `403`, auditada pelo próprio `authz.check` com a ação que faltou
      (`directory.entries.create` ou `directory.entries.edit`), e não com a ação da rota;
    - a varredura de autorização tem fixtures para perfis só com `view`, só com `create`, só com
      `edit` e com os dois, cada um com um arquivo só de criações, um só de atualizações e um
      misto; o `audit-coverage` confere a ação gravada em cada recusa.
11. **Auditoria**: um evento `directory.import` por confirmação, com `{ tipo, criados,
    atualizados, recusados, categoriasCriadas }`, gravado na mesma transação da importação. A
    pré-visualização não gera evento. Os itens gravados **não** geram um evento cada: a
    importação é uma operação só (FR-027a). É a exceção explícita da FR-035 e da SC-008, emendadas
    com a aprovação da P15 em 2026-12-04 (research R18).

## Motivos de recusa por linha (pt-BR, exibidos no relatório)

- "Campo obrigatório vazio: <coluna>"
- "E-mail inválido"
- "Telefone com caracteres não permitidos"
- "Endereço precisa começar com http:// ou https://"
- "Valor não reconhecido em <coluna>: use sim ou não"
- "Sigla repetida nas linhas <a> e <b>"
- "Departamento superior <sigla> não encontrado"
- "Departamento superior forma um ciclo (<A> → <B> → <A>)"
- "Departamento <sigla> não encontrado" (sistemas)
- "Texto acima de <n> caracteres em <coluna>"
- "Quebra de linha não permitida em <coluna>"

## Exportação

- Mesmas colunas e nomes de cabeçalho da importação, na ordem das tabelas acima. Um arquivo
  exportado pode ser importado de volta sem mudança (teste de ida e volta).
- Todos os itens, ativos e inativos, ordenados por categoria, `ordem` e nome.
- **Proteção contra fórmulas**: toda célula que começa com `=`, `+`, `-`, `@`, tabulação ou CR
  recebe `'` na frente. É a função `csvField` da fase 001, movida para
  `apps/server/src/core/http/csv.ts` junto com um `csvRow(fields: string[])` genérico e o leitor
  RFC 4180. O `csvLine(AuditEventDto)` da auditoria continua em `modules/audit`.
- **Ida e volta**: uma célula que já começa com um ou mais `'` seguidos de `= + - @` recebe mais um
  `'`, que a importação retira (só no diretório; `csvField` não muda).
- `Content-Type: text/csv; charset=utf-8` e
  `Content-Disposition: attachment; filename="diretorio-<departamentos|sistemas>-AAAA-MM-DD.csv"`.
  O cabeçalho `X-Total-Rows` traz a quantidade de linhas.
- Auditoria `directory.export` com `{ tipo, linhas }`.

## Planilha de exemplo para download

`GET /directory/sample.csv?kind=` devolve o cabeçalho completo e uma linha de exemplo
fictícia:
- departamentos: `ADM;Administração;;Áreas-meio;(61) 3333-0000;1234;adm@exemplo.org;Bloco A, sala 1;8h às 18h;;10;sim`;
- sistemas: `Protocolo;https://protocolo.exemplo.org;Atendimento;Abertura e consulta de processos;ADM;interno;10;sim`.

A planilha de exemplo também tem BOM (o termo "modelo" fica reservado ao modelo de página). Baixá-la não gera evento de auditoria.
