# Contrato do Formato de Backup (`.mibk`)

Nome: `mi-backup-<AAAAMMDD-HHMMSS>-<kind>.mibk`.

## Estrutura

```text
[ magic "MIBK" (4 bytes) ][ format version u16 = 1 ]
[ header length u32 ][ header JSON (UTF-8, não cifrado) ]
[ chunk 1 ] ... [ chunk N ]
```

Header JSON (não contém dados sensíveis):

```json
{
  "app": "modelo-intranet",
  "appVersion": "1.0.0",
  "createdAt": "2026-12-02T05:00:00Z",
  "kind": "scheduled",
  "schemaVersions": { "system": 1, "access": 1, "auth": 1, "audit": 1, "backup": 1 },
  "kdf": { "name": "scrypt", "salt": "<b64>", "N": 131072, "r": 8, "p": 1 },
  "cipher": "aes-256-gcm-chunked",
  "chunkSize": 1048576,
  "noncePrefix": "<b64 7 bytes>"
}
```

## Cifragem

- Chave = `scrypt(senha de backup, salt)` → 32 bytes. O header inteiro entra como AAD do
  primeiro chunk (detecta adulteração do header).
- Conteúdo em claro = arquivo **tar** (pure JS) com:
  - `manifest.json` — lista de arquivos com tamanho e SHA-256;
  - `db/app.sqlite` — snapshot consistente gerado com a API de backup online do SQLite (ou
    `VACUUM INTO`), sem parar o site;
  - `uploads/**` — arquivos enviados.
- Fluxo tar → gzip → chunks de 1 MiB, cada um cifrado com AES-256-GCM, nonce =
  `noncePrefix (7 B) || contador u32 (4 B) || flag de último (1 B)`; cada chunk gravado como
  `[len u32][ciphertext][tag 16 B]`. O flag de último chunk impede truncamento.

## Validação na restauração (FR-043)

1. Magic, versão de formato e `app` conferem; senão `422 invalid_backup`.
2. `schemaVersions` de cada módulo ≤ versão atual; senão `422 newer_version`.
3. Senha → chave; falha de autenticação no 1º chunk → `400 bad_backup_password`.
4. Extração para `data/tmp/restore-<id>/` com verificação de cada chunk; caminhos do tar são
   normalizados e rejeitados se saírem do diretório (path traversal) ou forem links.
5. `manifest.json` confere tamanhos e SHA-256.
6. Só então: modo manutenção → backup `safety` do estado atual → troca atômica de `db/` e
   `uploads/` → migrações das versões antigas → invalidação de todas as sessões → fim da
   manutenção.
