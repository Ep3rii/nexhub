# Contrato de Configuração da Instalação

Arquivo `.env` na raiz da instalação (gerado pelo `setup.mjs`, permissão restrita à conta do
serviço: `chmod 600` no Linux; ACL só para a conta do serviço e Administradores no Windows).
Validado por esquema no boot; valor inválido → a aplicação não sobe e registra o motivo.

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `NEXHUB_DATA_DIR` | não | `./data` | Diretório de dados (FR-006): `db/`, `uploads/`, `backups/`, `logs/`, `tmp/` |
| `NEXHUB_HOST` | não | `0.0.0.0` | Interface de escuta |
| `NEXHUB_PORT` | não | `8020` | Porta |
| `NEXHUB_TRANSPORT` | sim | — | `http` \| `https` \| `proxy` (FR-050) |
| `NEXHUB_TLS_PFX` / `NEXHUB_TLS_PFX_PASSPHRASE` | se https e PFX | — (sem padrão no servidor) | Gravadas pelo instalador: ele **copia** o certificado informado para `NEXHUB_DATA_DIR/tls/server.pfx`, com leitura restrita à conta do serviço, e aponta a variável para a cópia. Fora do instalador (ex.: Docker), informe o caminho |
| `NEXHUB_TLS_CERT` / `NEXHUB_TLS_KEY` | se https e PEM | — (sem padrão no servidor) | Idem, com as cópias em `NEXHUB_DATA_DIR/tls/server.crt` e `server.key`. Em `https`, é obrigatório informar o PFX **ou** o par certificado/chave |
| `NEXHUB_HTTP_REDIRECT_PORT` | não | vazio | Se definido em `https`, escuta HTTP nessa porta só para redirecionar (opção `--http-redirect-port` do instalador); fora de `https` é recusado |
| `NEXHUB_TRUSTED_PROXIES` | se proxy | — | Lista CIDR dos proxies cujo `X-Forwarded-For/Proto` é aceito |
| `NEXHUB_PUBLIC_ORIGIN` | sim | perguntado pelo instalador (sugestão `<esquema>://<nome do host>:<porta>`) | Origem usada pelo navegador (`https://nexhub.org.local`); base da verificação de `Origin` (CSRF), do cookie `__Host-`/`Secure` e do HSTS |
| `NEXHUB_BACKUP_SIGNING_SEED` | sim | gerado | 32 bytes base64url; semente da chave Ed25519 que assina os backups (backup-format.md). Fica fora do banco e dos backups; guarde uma cópia do `.env` em local seguro |
| `NEXHUB_SESSION_SECRET` | sim | gerado | 32 bytes base64url; usado em HMAC internos |
| `NEXHUB_LOG_LEVEL` | não | `info` | `debug` \| `info` \| `warn` \| `error` |
| `NEXHUB_UPLOAD_MAX_BYTES` | não | `10737418240` | Limite de upload de backup |
| `NEXHUB_IMAGE_MAX_BYTES` | não | `5242880` (5 MiB) | **Fase 002.** Limite de envio de imagem do site, em bytes; faixa aceita de `1048576` a `20971520` (1 a 20 MiB), fora dela o boot falha. Vale em `POST /site/images` (acima dele, `413 payload_too_large` e o arquivo parcial é removido) e é exposto ao painel em `maxBytes` de `GET /site/images`, para a recusa antes do envio e a mensagem ([api.md da 002](../../002-site-builder/contracts/api.md), "Imagens") |

Não vão para o `.env`: senha do administrador e senha de backup (só usadas para gerar o hash da
senha e para cifrar a chave privada do keyring de backup no banco). O nome do site vai para
`system_settings`.

Regras:
- Em `http`, cookies não usam `Secure`; o painel exibe aviso permanente "conexão sem
  criptografia".
- Em `https`, certificado inválido/expirado/chave divergente → falha no boot (edge case da spec).
- Em `proxy`, cabeçalhos `X-Forwarded-*` de origens fora de `NEXHUB_TRUSTED_PROXIES` são ignorados;
  HSTS é enviado quando `NEXHUB_PUBLIC_ORIGIN` é `https://`.
- Renovar o certificado: `node setup.mjs install --update-tls --tls-pfx=...` (copia para
  `data/tls/` e reinicia o serviço).
