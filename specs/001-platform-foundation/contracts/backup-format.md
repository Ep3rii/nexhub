# Contrato do Formato de Backup (`.mibk`)

## Nome do arquivo e procedência

Nome gerado **sempre pelo servidor** (nunca a partir de dados do cliente):
`mi-backup-<AAAAMMDD-HHMMSS>-<kind>-<rand6>.mibk`, onde `kind` ∈ `scheduled | manual | safety |
uploaded` e `rand6` são 6 caracteres base32 aleatórios.

O `kind` do **nome do arquivo** é a procedência autoritativa (usada na lista e na retenção). O
`kind` do header registra apenas como o arquivo foi gerado na origem: um arquivo `scheduled`
enviado de outra instalação é salvo como `...-uploaded-....mibk` e tratado como `uploaded`.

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
[ magic "MIBK" (4 B) ][ format version u16 = 1 ]
[ header length u32 ][ header JSON (UTF-8, não cifrado) ][ keyCheck (32 B) ]
[ chunk 1 ] ... [ chunk N ]
```

- `header length` ≤ 64 KiB; acima disso → `422 invalid_backup` sem ler o resto.
- `keyCheck` = `HMAC-SHA256(checkKey, bytes exatos de magic ‖ version ‖ header length ‖ header
  JSON)`. Fica **fora** do JSON, então não há canonicalização: valem os bytes gravados.

Header JSON (sem dados sensíveis):

```json
{
  "app": "modelo-intranet",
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
2. `HKDF-SHA256(shared, hkdfSalt, "mibk/v1")` → 64 B: `fileKey` (32 B) ‖ `checkKey` (32 B).
3. `keyCheck` conforme a Estrutura.
4. Conteúdo em claro = **tar** com `manifest.json` (arquivos, tamanho, SHA-256) + cada caminho de
   `paths` (união dos `backup.paths` declarados pelos módulos; nesta fase `db` — contendo só
   `db/app.sqlite`, snapshot online via `sqlite.backup()` — e `uploads`).
5. tar → gzip → blocos de 1 MiB cifrados com AES-256-GCM (`fileKey`), nonce = `noncePrefix (7 B)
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
internamente sem tentar adquirir a trava de novo. O banco restaurado é **preparado por completo
antes da troca**; a troca dos diretórios é o único ponto sem volta.

1. Modo manutenção; aguarda requisições e downloads em andamento terminarem (máx. 30 s; os que
   restarem são cancelados) e pausa os jobs.
2. Gera o backup `safety` do estado atual.
3. Valida e extrai (passos 1–6 acima) em `data/tmp/restore-<id>/`. Todo caminho declarado em
   `backup.paths` que não vier no arquivo é criado vazio no staging, para que **todos** os
   caminhos sejam trocados juntos.
4. **Prepara o banco restaurado** abrindo `data/tmp/restore-<id>/db/app.sqlite` numa conexão
   separada: aplica as migrações até as versões atuais e chama o gancho `onRestore(staged,
   current)` de cada módulo, em ordem de boot (ver module-contract). Nesta fase:
   - `system`: copia `backup.keyring` e `jobs.lastRun` do banco atual;
   - `audit`: copia os eventos do banco atual com `at > header.snapshotAt`, **sem** a coluna `id`
     (o banco restaurado gera novos ids), ignorando linhas idênticas (`at`, `user_id`, `action`,
     `resource`, `summary`) já presentes, e grava o evento `backup.restore` (sucesso);
   - `auth`: apaga todas as sessões e bloqueios.
   Por fim `PRAGMA wal_checkpoint(TRUNCATE)` e fecha a conexão, deixando um único arquivo.
   Falha neste passo → staging apagado, nada trocado, `backup.restore` com `outcome=error`.
5. Grava `data/restore.journal` (`{ id, stage: "prepared", paths, staging, previous }`) com
   fsync.
6. `db.close()` no `DbHandle` do núcleo, após `wal_checkpoint(TRUNCATE)`. Para cada caminho de
   `paths` (diretórios inteiros: `db/` com seus `-wal`/`-shm`, `uploads/`): renomeia o atual
   para `data/.previous-<id>/<caminho>` e move o preparado de `data/tmp/restore-<id>/<caminho>`
   (mesmo volume). No Windows, `EBUSY`/`EPERM` são repetidos com espera crescente por até 10 s;
   se persistirem, desfaz os caminhos já movidos, reabre o banco atual e encerra com
   `backup.restore` `outcome=error`. Com todos os caminhos trocados, grava o journal com
   `stage: "swapped"` e fsync — **ponto sem volta**.
7. `db.reopen()`; remove `data/.previous-<id>/`, o staging e o journal; sai do modo manutenção;
   retoma os jobs.

**Recuperação no boot** (só sistema de arquivos, antes de abrir o banco, em
`core/db/restore-journal.ts`): se `data/restore.journal` existir —

- `prepared` → para cada caminho com cópia em `data/.previous-<id>/`: remove o que estiver no
  lugar e devolve a cópia; apaga o staging e o journal; grava `data/restore.failed` (`{ id }`).
  Quando o módulo `backup` sobe, registra `backup.restore` com `outcome=error` a partir desse
  arquivo e o apaga.
- `swapped` → a troca já está completa e o banco já está preparado; só remove
  `data/.previous-<id>/`, o staging e o journal.

Enquanto `data/restore.journal` existir, os comandos locais do `setup.mjs` que abrem o banco
(`reset-*`) recusam executar e orientam a iniciar o serviço.
