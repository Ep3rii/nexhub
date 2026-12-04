# Docker (opcional)

A forma recomendada de instalar é o pacote com `node setup.mjs install` (serviço do Windows ou
systemd). O Docker serve para quem já opera contêineres.

- Imagem `node:26-slim`, usuário sem privilégios `node`, dados no volume `/data`.
- Sem `.env`: a configuração vem de variáveis de ambiente (`compose.env`).
- Contêiner somente leitura, sem capabilities, com `no-new-privileges`.
- Healthcheck em `/api/v1/health`.

## Primeira execução

Crie um `bootstrap.json` temporário (senha do administrador pela política; senha de backup com no
mínimo 12 caracteres, **guarde-a**: sem ela nenhum backup pode ser restaurado):

```json
{
  "siteName": "Intranet",
  "admin": { "username": "admin", "displayName": "Administrador", "password": "..." },
  "backupPassword": "..."
}
```

```sh
docker compose -f deploy/docker/compose.yaml run --rm -T intranet --bootstrap < bootstrap.json
rm bootstrap.json
docker compose -f deploy/docker/compose.yaml up -d
```

O bootstrap é idempotente: rodar de novo só aplica migrações (o JSON pode ser `{}`).

## HTTPS

O padrão do exemplo é `NEXHUB_TRANSPORT=proxy` atrás de um proxy reverso com TLS. Para TLS no próprio
contêiner, monte o certificado como somente leitura (ex.: `./tls:/tls:ro`) e use
`NEXHUB_TRANSPORT=https` com `NEXHUB_TLS_PFX=/tls/server.pfx` (ou `NEXHUB_TLS_CERT`/`NEXHUB_TLS_KEY`).
