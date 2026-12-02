# Contrato de Configuração da Instalação

Arquivo `.env` na raiz da instalação (gerado pelo `setup.mjs`, permissão restrita à conta do
serviço: `chmod 600` no Linux; ACL só para a conta do serviço e Administradores no Windows).
Validado por esquema no boot; valor inválido → a aplicação não sobe e registra o motivo.

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `MI_DATA_DIR` | sim | `./data` | Diretório de dados (FR-006): `db/`, `uploads/`, `backups/`, `logs/`, `tmp/` |
| `MI_HOST` | não | `0.0.0.0` | Interface de escuta |
| `MI_PORT` | não | `8020` | Porta |
| `MI_TRANSPORT` | sim | — | `http` \| `https` \| `proxy` (FR-050) |
| `MI_TLS_PFX` / `MI_TLS_PFX_PASSPHRASE` | se https e PFX | `data/tls/server.pfx` | O instalador **copia** o certificado informado para `MI_DATA_DIR/tls/` com leitura restrita à conta do serviço |
| `MI_TLS_CERT` / `MI_TLS_KEY` | se https e PEM | `data/tls/server.crt` / `server.key` | Idem (cópia em `data/tls/`) |
| `MI_HTTP_REDIRECT_PORT` | não | vazio | Se definido em `https`, escuta HTTP nessa porta só para redirecionar |
| `MI_TRUSTED_PROXIES` | se proxy | — | Lista CIDR dos proxies cujo `X-Forwarded-For/Proto` é aceito |
| `MI_PUBLIC_ORIGIN` | sim | perguntado pelo instalador (sugestão `<esquema>://<nome do host>:<porta>`) | Origem usada pelo navegador (`https://intranet.org.local`); base da verificação de `Origin` (CSRF), do cookie `__Host-`/`Secure` e do HSTS |
| `MI_BACKUP_SIGNING_SEED` | sim | gerado | 32 bytes base64url; semente da chave Ed25519 que assina os backups (backup-format.md). Fica fora do banco e dos backups; guarde uma cópia do `.env` em local seguro |
| `MI_SESSION_SECRET` | sim | gerado | 32 bytes base64url; usado em HMAC internos |
| `MI_LOG_LEVEL` | não | `info` | `debug` \| `info` \| `warn` \| `error` |
| `MI_UPLOAD_MAX_BYTES` | não | `10737418240` | Limite de upload de backup |

Não vão para o `.env`: senha do administrador e senha de backup (só usadas para gerar o hash da
senha e para cifrar a chave privada do keyring de backup no banco). O nome do site vai para
`system_settings`.

Regras:
- Em `http`, cookies não usam `Secure`; o painel exibe aviso permanente "conexão sem
  criptografia".
- Em `https`, certificado inválido/expirado/chave divergente → falha no boot (edge case da spec).
- Em `proxy`, cabeçalhos `X-Forwarded-*` de origens fora de `MI_TRUSTED_PROXIES` são ignorados;
  HSTS é enviado quando `MI_PUBLIC_ORIGIN` é `https://`.
- Renovar o certificado: `node setup.mjs install --update-tls --tls-pfx=...` (copia para
  `data/tls/` e reinicia o serviço).
