# Contrato do Formato de Backup (`.mibk`)

## Nome do arquivo e procedência

Nome gerado **sempre pelo servidor** (nunca a partir de dados do cliente):
`mi-backup-<AAAAMMDD-HHMMSS>-<kind>-<rand6>.mibk`, onde `kind` ∈ `scheduled | manual | safety |
uploaded` e `rand6` são 6 caracteres base32 aleatórios.

O `kind` do **nome do arquivo** é a procedência autoritativa (usada na lista e na retenção). O
`kind` do header registra apenas como o arquivo foi gerado na origem: um arquivo `scheduled`
enviado de outra instalação é salvo como `...-uploaded-....mibk` e tratado como `uploaded`.

## Chaves (keyring da instalação)

Gerado pelo instalador (FR-042a) e guardado em `system_settings` chave `backup.keyring`:

```json
{
  "keyId": "<b64url: SHA-256(publicKey)[0..16]>",
  "publicKey": "<b64: X25519 SPKI DER>",
  "wrappedPrivateKey": {
    "kdf": { "name": "scrypt", "salt": "<b64 16 B>", "N": 131072, "r": 8, "p": 1 },
    "nonce": "<b64 12 B>", "ciphertext": "<b64: PKCS8 DER cifrado AES-256-GCM>", "tag": "<b64 16 B>"
  }
}
```

- **Cifrar não exige senha**: o servidor usa só `publicKey`. Backups automáticos, manuais e de
  segurança são gerados sem intervenção (FR-041).
- **Decifrar exige a senha de backup**: `scrypt(senha, salt)` (com `maxmem` ≥ 256 MiB) abre
  `wrappedPrivateKey`. O servidor nunca guarda a senha nem a chave privada em claro.
- **Trocar a senha** (FR-042b): exige a senha atual; a mesma chave privada é recifrada com a
  nova senha. Backups desta instalação (mesmo `keyId`) passam a abrir com a senha nova.

## Estrutura

```text
[ magic "MIBK" (4 B) ][ format version u16 = 1 ]
[ header length u32 ][ header JSON (UTF-8, não cifrado) ]
[ chunk 1 ] ... [ chunk N ]
```

Header JSON (sem dados sensíveis):

```json
{
  "app": "modelo-intranet",
  "appVersion": "1.0.0",
  "createdAt": "2026-12-02T05:00:00Z",
  "originKind": "scheduled",
  "schemaVersions": { "system": 1, "access": 1, "auth": 1, "audit": 1, "backup": 1 },
  "paths": ["db/app.sqlite", "uploads"],
  "keyId": "<keyId do keyring usado>",
  "wrappedPrivateKey": { "...": "cópia do keyring no momento do backup" },
  "ephemeralPublicKey": "<b64: X25519 SPKI DER, gerado por arquivo>",
  "hkdfSalt": "<b64 32 B>",
  "cipher": "aes-256-gcm-stream",
  "chunkSize": 1048576,
  "noncePrefix": "<b64 7 B>",
  "keyCheck": "<b64: HMAC-SHA256(checkKey, header canônico sem keyCheck)>"
}
```

## Cifragem (por arquivo)

1. `shared = X25519(ephemeralPrivate, publicKey)`.
2. `HKDF-SHA256(shared, hkdfSalt, "mibk/v1")` → 64 B: `fileKey` (32 B) ‖ `checkKey` (32 B).
3. `keyCheck` = HMAC do header canônico (JSON com chaves ordenadas, sem `keyCheck`).
4. Conteúdo em claro = **tar** com `manifest.json` (arquivos, tamanho, SHA-256) + cada caminho de
   `paths` (união dos `backup.paths` declarados pelos módulos; nesta fase `db/app.sqlite` —
   snapshot online via `sqlite.backup()` — e `uploads/`).
5. tar → gzip → blocos de 1 MiB cifrados com AES-256-GCM (`fileKey`), nonce = `noncePrefix (7 B)
   ‖ contador u32 BE (4 B) ‖ flag último (1 B)`; o header inteiro é AAD do 1º bloco; cada bloco
   gravado como `[len u32][ciphertext][tag 16 B]`. O flag de último bloco detecta truncamento e
   o contador detecta reordenação.

## Validação na restauração (FR-043)

1. Magic, versão de formato e `app` → senão `422 invalid_backup`.
2. `schemaVersions` ≤ versões atuais por módulo → senão `422 newer_version`.
3. Chave privada: se `header.keyId` = `keyring.keyId` da instalação, abre o `wrappedPrivateKey`
   **do keyring atual** com a senha informada (senha vigente); senão, abre o `wrappedPrivateKey`
   **do header** (senha vigente na origem). Falha de autenticação do GCM → `400
   bad_backup_password`.
4. Deriva `fileKey`/`checkKey`; `keyCheck` divergente → `422 invalid_backup` (header adulterado).
5. Decifra e extrai para `data/tmp/restore-<id>/` verificando cada bloco (falha → `422
   invalid_backup`); entradas do tar com `..`, caminho absoluto, link ou fora de `paths` são
   rejeitadas; tamanho por entrada limitado ao do manifesto.
6. `manifest.json` confere tamanhos e SHA-256 → senão `422 invalid_backup`.

## Execução da restauração (FR-044)

Toda a sequência roda sob a **mesma trava** de backup (FR-045); o backup de segurança é chamado
internamente sem tentar adquirir a trava de novo.

1. Modo manutenção; aguarda requisições em andamento terminarem (máx. 30 s) e pausa os jobs.
2. Gera o backup `safety` do estado atual.
3. Lê do banco atual os `audit_events` com `at` > `header.createdAt` e o valor de `jobs.lastRun`
   (para reaplicar após a troca).
4. Grava `data/restore.journal` (`{ id, stage: "prepared", paths, staging, previous }`) com fsync.
5. Fecha a conexão do banco (o `DbHandle` do núcleo fica indisponível, ver module-contract).
6. Para cada caminho de `paths`: renomeia o atual para `data/.previous-<id>/…` e move o restaurado
   de `data/tmp/restore-<id>/…` (renomeações no mesmo volume); journal `stage: "swapped"`.
7. Reabre o banco, aplica migrações, reinsere os `audit_events` do passo 3, reaplica
   `jobs.lastRun`, apaga todas as sessões, grava o evento `backup.restore` (sucesso).
8. Remove `data/.previous-<id>/` e o journal; sai do modo manutenção; retoma os jobs.

**Recuperação no boot**: se `data/restore.journal` existir — `prepared` → desfaz (mantém o atual,
apaga staging); `swapped` → conclui os passos 7–8. Falha em qualquer passo antes de `swapped`
restaura os caminhos de `data/.previous-<id>/` e registra `backup.restore` com `outcome=error`.
