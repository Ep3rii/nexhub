# Contrato do Formato de Backup (`.nxbk`)

## Nome do arquivo e procedência

Nome gerado **sempre pelo servidor** (nunca a partir de dados do cliente):
`nexhub-backup-<AAAAMMDD-HHMMSS>-<kind>-<rand6>.nxbk`, onde `kind` ∈ `scheduled | manual | safety |
uploaded` e `rand6` são 6 caracteres base32 aleatórios.

O `kind` do **nome do arquivo** é a procedência autoritativa (usada na lista e na retenção). O
`kind` do header registra apenas como o arquivo foi gerado na origem: um arquivo `scheduled`
enviado de outra instalação é salvo como `...-uploaded-....nxbk` e tratado como `uploaded`.

## Chaves (keyring da instalação)

Gerado pelo instalador (FR-042a) e guardado em `system_settings` chave `backup.keyring`. Guarda
**todas** as chaves que a instalação já usou; só a atual cifra backups novos.

```json
{
  "currentKeyId": "<keyId da chave atual>",
  "keys": [
    {
      "keyId": "<b64url: SHA-256(publicKey)[0..16]>",
      "publicKey": "<b64: X25519 SPKI DER>",
      "createdAt": "2026-12-02T05:00:00Z",
      "exportWrap": "<WrappedKey: só esta chave privada, cifrada com a senha vigente quando a chave foi criada; nunca é recifrada>"
    }
  ],
  "vault": "<WrappedKey: JSON { keyId → PKCS8 DER b64 } com TODAS as chaves privadas, cifrado com a senha atual>"
}
```

`WrappedKey` = `{ "kdf": { "name": "scrypt", "salt": "<b64 16 B>", "N": 131072, "r": 8, "p": 1 },
"nonce": "<b64 12 B>", "ciphertext": "<b64>", "tag": "<b64 16 B>" }`, com AES-256-GCM sob a chave
de 32 B derivada por scrypt (`maxmem` 256 MiB, sob o semáforo de 1 hash por vez do T017).

- **Cifrar não exige senha**: o servidor usa só a `publicKey` da chave atual. Backups
  automáticos, manuais e de segurança são gerados sem intervenção (FR-041).
- **Decifrar exige a senha de backup**. O servidor nunca guarda a senha nem chave privada em
  claro.
- **Senha de backup**: no mínimo 12 caracteres e fora da lista de senhas comuns, regra fixa
  (independe de `security.params.minPasswordLength`), FR-042a.
- **Trocar a senha** (FR-042b): exige a senha atual, que abre o `vault`; gera um **novo par
  X25519**, que passa a ser o atual (com `exportWrap` sob a senha nova); o `vault` com todas as
  chaves é recifrado com a senha nova. Efeitos:
  - todos os backups desta instalação (qualquer `keyId` presente em `keys`) abrem com a senha
    nova;
  - quem tiver um arquivo antigo e a senha antiga abre só as chaves antigas (via `exportWrap` do
    header), **nunca** os backups gerados após a troca. Trocar a senha depois de um vazamento
    protege os backups futuros.
- **Restauração não altera o keyring**: o `backup.keyring` atual é copiado para o banco
  restaurado (passo 4), inclusive ao restaurar backup de outra instalação.

## Estrutura

```text
[ magic "NXBK" (4 B) ][ format version u16 = 1 ]
[ header length u32 ][ header JSON (UTF-8, não cifrado) ][ keyCheck (32 B) ]
[ chunk 1 ] ... [ chunk N ]
[ assinatura: "NXSG" (4 B) ][ chave pública Ed25519 (32 B) ][ assinatura Ed25519 (64 B) ]
```

### Assinatura de procedência

A cifragem usa só chaves públicas, então quem conhece uma `publicKey` (por exemplo, lida de um
backup antigo decifrado) conseguiria montar um arquivo que passa no `keyCheck`. Para impedir
que um arquivo forjado seja restaurado sem aviso, todo backup gerado pela instalação é
**assinado**:

- Chave de assinatura Ed25519 derivada de `NEXHUB_BACKUP_SIGNING_SEED` (32 B no `.env`, gerado pelo
  instalador; fica **fora** do banco e, portanto, fora de qualquer backup). Assina sem senha,
  então backups automáticos continuam sem intervenção.
- Assinatura = Ed25519 sobre `"nxbk-sig/v1" ‖ SHA-256(todos os bytes do arquivo antes do trecho
  "NXSG")`, calculado em stream durante a gravação.
- Um arquivo é **verificado** quando a assinatura é válida e a chave pública do trecho é a desta
  instalação. Caso contrário (backup de outra instalação, `.env` perdido ou trocado, assinatura
  ausente ou inválida) ele é **não verificado**: pode ser restaurado, mas só com confirmação
  explícita (`acceptUnverified: true` na API e um aviso destacado com confirmação digitada na
  tela). Sem essa confirmação → `422 unprocessable/unverified_backup`.
- O estado fica em `backup_runs.signature` (data-model) e é recalculado na extração (passo 2 da
  execução), antes de qualquer mudança.
- Perder ou trocar `NEXHUB_BACKUP_SIGNING_SEED` não impede restaurar: os backups antigos passam a
  exigir a confirmação de não verificado.

- `header length` ≤ 64 KiB; acima disso → `422 invalid_backup` sem ler o resto.
- `keyCheck` = `HMAC-SHA256(checkKey, bytes exatos de magic ‖ version ‖ header length ‖ header
  JSON)`. Fica **fora** do JSON, então não há canonicalização: valem os bytes gravados.

Header JSON (sem dados sensíveis):

```json
{
  "app": "nexhub",
  "appVersion": "1.0.0",
  "createdAt": "2026-12-02T05:00:00Z",
  "snapshotAt": "2026-12-02T05:00:01.234Z",
  "originKind": "scheduled",
  "schemaVersions": { "system": 1, "access": 1, "auth": 1, "audit": 1, "backup": 1 },
  "paths": ["db", "uploads"],
  "keyId": "<keyId da chave atual no momento do backup>",
  "wrappedPrivateKey": "<exportWrap dessa chave>",
  "ephemeralPublicKey": "<b64: X25519 SPKI DER, gerado por arquivo>",
  "hkdfSalt": "<b64 32 B>",
  "cipher": "aes-256-gcm-stream",
  "chunkSize": 1048576,
  "noncePrefix": "<b64 7 B>"
}
```

`snapshotAt` é o instante em que o snapshot do banco foi concluído (usado no passo 4 da
restauração).

## Cifragem (por arquivo)

1. `shared = X25519(ephemeralPrivate, publicKey atual)`.
2. Recusa `shared` todo em zeros (chave pública de ordem baixa). `HKDF-SHA256(shared, hkdfSalt,
   info = "nxbk/v1" ‖ ephemeralPublicKey ‖ publicKey do destinatário)` → 64 B: `fileKey` (32 B)
   ‖ `checkKey` (32 B). Incluir as duas chaves públicas amarra a chave do arquivo ao par usado.
3. `keyCheck` conforme a Estrutura.
4. Conteúdo em claro = **tar** com `manifest.json` como **primeira entrada** (arquivos, tamanho,
   SHA-256, calculados numa leitura prévia e conferidos de novo durante a gravação; pastas, inclusive
   vazias) + cada caminho de
   `paths` (união dos `backup.paths` declarados pelos módulos; nesta fase `db` — contendo só
   `db/app.sqlite`, snapshot online via `sqlite.backup()` — e `uploads`).
5. O arquivo é gravado em `data/tmp/<nome>.partial` e só é renomeado para `data/backups/<nome>`
   depois do último bloco e do fsync; um backup interrompido nunca aparece na lista.
6. tar → gzip → blocos de 1 MiB cifrados com AES-256-GCM (`fileKey`), nonce = `noncePrefix (7 B)
   ‖ contador u32 BE (4 B) ‖ flag último (1 B)`; magic ‖ version ‖ header length ‖ header JSON
   ‖ keyCheck é AAD do 1º bloco; cada bloco gravado como `[len u32][ciphertext][tag 16 B]`. O
   flag de último bloco detecta truncamento e o contador detecta reordenação. Como `fileKey` é
   nova a cada arquivo (par efêmero + sal aleatório), nonces nunca se repetem sob a mesma chave.

## Validação na restauração (FR-043)

Os campos do header são tratados como não confiáveis até o passo 4.

1. Magic, versão de formato, `header length` ≤ 64 KiB, JSON válido pelo esquema e `app` → senão
   `422 invalid_backup`.
2. `schemaVersions` ≤ versões atuais por módulo → senão `422 newer_version`. `paths` deve estar
   contido nos `backup.paths` declarados hoje → senão `422 invalid_backup`.
3. Chave privada: se `header.keyId` está em `keyring.keys`, abre o `vault` **atual** com a senha
   informada (senha vigente desta instalação); senão, abre o `wrappedPrivateKey` **do header**
   (senha vigente na origem quando aquela chave foi criada), aceitando só `kdf` scrypt com
   `N ≤ 2^17`, `r = 8`, `p = 1`. Falha de autenticação do GCM → `400 bad_backup_password`.
   Limitação aceita: num backup de outra instalação, um `wrappedPrivateKey` adulterado também
   aparece como `bad_backup_password`, porque não há como distinguir os dois casos sem a senha.
4. Deriva `fileKey`/`checkKey`; `keyCheck` divergente → `422 invalid_backup` (header adulterado).
5. Decifra e extrai para `data/tmp/restore-<id>/` verificando cada bloco (falha → `422
   invalid_backup`); entradas do tar com `..`, caminho absoluto, link ou fora de `paths` são
   rejeitadas; tamanho por entrada limitado ao do manifesto.
6. `manifest.json` confere tamanhos e SHA-256 → senão `422 invalid_backup`.

## Execução da restauração (FR-044)

Toda a sequência roda sob a **mesma trava** de backup (FR-045); o backup de segurança é chamado
internamente sem tentar adquirir a trava de novo. Nada muda no sistema até a senha e o header
serem verificados; o banco restaurado é **preparado por completo antes da troca**, e a troca dos
diretórios é o único ponto sem volta.

1. **Verificação síncrona** (antes de responder, com o site no ar): passos 1–4 da
   validação; se `backup_runs.signature` não for `valid`, exige `acceptUnverified: true`
   (senão `422 unverified_backup`). Senha errada → `400 bad_backup_password` auditado, sem manutenção nem backup de
   segurança. A 5ª senha errada em 15 minutos abre um bloqueio **fixo** de 15 minutos: novas
   tentativas de restauração (e de troca da senha de backup) recebem `429 locked` com
   `retryAfterSeconds` (contador em memória, por instalação).
2. Ainda antes de responder, extrai e verifica (passos 5–6) em `data/tmp/restore-<id>/` com o
   site no ar, recalculando a assinatura; se o resultado não for `valid` e não houver
   `acceptUnverified`, recusa. Todo caminho declarado em `backup.paths` que não vier no arquivo é
   criado vazio no staging, para que **todos** os caminhos sejam trocados juntos. Falha → staging
   apagado, nada alterado, `422 unprocessable` (`invalid_backup` ou `unverified_backup`) e
   `backup.restore` com `outcome=error`. Só então responde `202`; os passos seguintes rodam em
   segundo plano, depois que a resposta sai (espera curta antes de entrar em manutenção, para
   não cancelar o próprio `202`).
3. Modo manutenção; cancela os downloads, pausa os jobs e aguarda as requisições em andamento
   terminarem (máx. 30 s). Se alguma não terminar, a restauração é **abortada** (sai da
   manutenção, nada é trocado, `backup.restore` com `outcome=error`): uma escrita tardia no banco
   atual se perderia na troca. A troca da senha de backup também usa a trava.
4. Gera o backup `safety` do estado atual.
5. **Prepara o banco restaurado** abrindo `data/tmp/restore-<id>/db/app.sqlite` numa conexão
   separada em modo defensivo (`trusted_schema=OFF`, `integrity_check` = ok; o banco é
   obrigatório no backup): aplica as migrações até as versões atuais; **higieniza o esquema**
   (triggers, views e índices diferentes dos que as migrações criam num banco do zero são
   removidos e os oficiais recriados; tabelas desconhecidas são removidas); só então chama o
   gancho `onRestore(staged, current, { snapshotAt })` de cada módulo, em ordem de boot (ver
   module-contract). Nesta fase:
   - `system`: copia `backup.keyring` e `jobs.lastRun` do banco atual;
   - `audit`: copia os eventos do banco atual com `at >= header.snapshotAt` (o instante
     autenticado do header, nunca um dado do banco restaurado), **sem** a coluna `id` (o banco
     restaurado gera novos ids); no mesmo milissegundo do snapshot, ignora linhas idênticas
     (`at`, `user_id`, `action`, `resource`, `summary`) já presentes. O evento `backup.restore`
     (sucesso) é gravado depois da troca, pela auditoria normal;
   - `auth`: apaga todas as sessões e bloqueios;
   - `backup`: copia a tabela `backup_runs` do banco atual (histórico e falhas sobrevivem).
   Por fim `PRAGMA wal_checkpoint(TRUNCATE)` e fecha a conexão, deixando um único arquivo.
   Falha neste passo → staging apagado, nada trocado, `backup.restore` com `outcome=error`.
6. Grava o journal `{ id, stage: "prepared", paths, staging, previous }` de forma atômica:
   escreve `data/restore.journal.tmp`, fsync, renomeia para `data/restore.journal` (no Linux,
   fsync também do diretório `data/`; no Windows, a renomeação NTFS é atômica e não há fsync de
   diretório). O mesmo procedimento vale para cada atualização do journal.
7. `db.close()` no `DbHandle` do núcleo, após `wal_checkpoint(TRUNCATE)`. Para cada caminho de
   `paths` (diretórios inteiros: `db/` com seus `-wal`/`-shm`, `uploads/`): renomeia o atual
   para `data/.previous-<id>/<caminho>` e move o preparado de `data/tmp/restore-<id>/<caminho>`
   (mesmo volume). No Windows, `EBUSY`/`EPERM` são repetidos com espera crescente por até 10 s;
   se persistirem, desfaz os caminhos já movidos, apaga o journal e o staging, reabre o banco
   atual, sai da manutenção e registra `backup.restore` com `outcome=error`. Se o próprio
   desfazimento falhar, o processo encerra com erro e o serviço reinicia: a recuperação no boot
   termina o trabalho. Com todos os caminhos trocados, atualiza o journal para
   `stage: "swapped"` — **ponto sem volta**.
8. `db.reopen()`; remove `data/.previous-<id>/`, o staging e o journal; sai do modo manutenção;
   retoma os jobs.

**Recuperação no boot** (só sistema de arquivos, antes de abrir o banco, em
`core/db/restore-journal.ts`): se `data/restore.journal` existir —

- `prepared`, ou journal ilegível (só pode ocorrer por corrupção, já que as gravações são
  atômicas) → para cada caminho com cópia em `data/.previous-<id>/`: remove o que estiver no
  lugar e devolve a cópia; apaga o staging e o journal; grava `data/restore.failed` (`{ id }`).
  Quando o módulo `backup` sobe, registra `backup.restore` com `outcome=error` a partir desse
  arquivo e o apaga.
- `swapped` → a troca já está completa e o banco já está preparado; só remove
  `data/.previous-<id>/`, o staging e o journal.

Sobras de `data/restore.journal.tmp` são apagadas. Enquanto `data/restore.journal` existir, os
comandos locais do `setup.mjs` que abrem o banco (`install` em reexecução, `reset-*`) recusam
executar e orientam a iniciar o serviço.
