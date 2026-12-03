# Revisão de segurança: backup (T097)

Escopo: `backup-keyring`, `stream-aead`, formato `.mibk` e journal de restauração
(research R6; constituição, princípio de segurança). Contrato:
[contracts/backup-format.md](../contracts/backup-format.md).

Arquivos:

- `apps/server/src/core/crypto/backup-keyring.ts`
- `apps/server/src/core/crypto/stream-aead.ts`
- `apps/server/src/modules/backup/format.ts`
- `apps/server/src/modules/backup/restore.ts`
- `apps/server/src/modules/backup/runner.ts`
- `apps/server/src/modules/backup/routes.ts`
- `apps/server/src/core/db/restore-journal.ts`

## Checklist

### Chaves (keyring)

- [x] A senha de backup e as chaves privadas nunca são gravadas em claro (banco, log, auditoria, header).
- [x] scrypt com N=2^17, r=8, p=1 e sal aleatório de 16 B; parâmetros do header limitados (N ≤ 2^17) antes de derivar.
- [x] AES-256-GCM do envelope com nonce aleatório de 12 B e AAD de domínio (`mibk/wrap/v1`).
- [x] Troca de senha: exige a atual, gera um novo par e recifra o cofre; a senha antiga não abre backups posteriores.
- [x] Restaurar nunca altera o keyring atual (gancho `system`).

### Cifragem por arquivo e STREAM

- [x] X25519 efêmero por arquivo; segredo todo em zeros recusado; HKDF-SHA256 com as duas chaves públicas no `info`.
- [x] `fileKey` e `checkKey` separados; `keyCheck` (HMAC) cobre os bytes exatos do preâmbulo, comparado em tempo constante.
- [x] Nonce = prefixo 7 B ‖ contador u32 ‖ flag de último; nunca se repete sob a mesma chave.
- [x] Preâmbulo como AAD do 1º bloco; bloco maior que o permitido recusado antes de ler os dados.
- [x] Truncamento, reordenação, duplicação e bytes extras detectados (testes em `stream-aead.test.ts`).
- [x] O texto em claro liberado antes do último bloco só vai para a área temporária e é descartado se o fim falhar.

### Formato e extração

- [x] Header até 64 KiB, esquema estrito; campos não confiáveis até o `keyCheck`.
- [x] Versões de esquema mais novas e caminhos não declarados recusados.
- [x] Manifesto primeiro; entradas só arquivo/pasta; sem `..`, absoluto, `\`, links, duplicadas ou fora do manifesto; tamanho limitado ao declarado; SHA-256 conferido.
- [x] Espaço em disco conferido antes de extrair (bomba de descompressão).
- [x] Assinatura Ed25519 sobre todo o arquivo antes do trecho final; "verificado" só com a chave desta instalação; não verificado exige confirmação explícita.
- [x] Senha de backup errada limitada (5 em 15 min → 429) e auditada.

### Restauração e journal

- [x] Nada muda antes de verificar header, versões, assinatura e senha.
- [x] Banco restaurado preparado (migrações + ganchos) antes da troca; falha aqui não troca nada.
- [x] Journal gravado de forma atômica (tmp → fsync → rename → fsync do diretório no Linux).
- [x] `prepared` → boot desfaz; `swapped` → boot conclui; journal ilegível → desfaz.
- [x] EBUSY/EPERM com repetição limitada e desfazimento; falha no desfazimento encerra o processo para a recuperação do boot.
- [x] Sessões e bloqueios apagados; auditoria posterior ao backup preservada sem duplicar.
- [x] Nomes de arquivo sempre gerados pelo servidor; download e exclusão só dentro de `data/backups`.
- [x] Upload em stream com limite de bytes e remoção do parcial.

## Registro das revisões

| Data | Revisor | Resultado | Achados / ações |
| ---- | ------- | --------- | --------------- |
| 2026-12-03 | Revisão independente automatizada (agente revisor, sem acesso às conclusões da implementação) | Aprovado após correções | F1 (médio) triggers/views/tabelas estranhas no banco restaurado → higiene do esquema contra o das migrações, modo defensivo, `trusted_schema=OFF`, `integrity_check` (`sanitize.ts`). F2 (médio) auditoria filtrada pelo `MAX(at)` do banco restaurado → filtro pelo `snapshotAt` autenticado. F3 backup sem banco esvaziava a instalação → banco obrigatório. F4 caminho ausente antes da troca, sobra `restore-*`, `"."` no journal → corrigidos. F5 nomes reservados/controle/ponto final e pastas fora do manifesto → recusados. F6 requisição presa após 30 s → restauração abortada; troca de senha sob a trava. F7 troca de senha sem limite → mesmo limite da restauração. F8 corpo vazio e arquivo sumido → `invalid_backup`/404. Testes de regressão em `backup.test.ts` e `format.test.ts`. Pendente: revisão humana externa antes da 1.0. |
