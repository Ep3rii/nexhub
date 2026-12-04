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
  "siteName": "Nexhub",
  "admin": { "username": "admin", "displayName": "Administrador", "password": "..." },
  "backupPassword": "..."
}
```

```sh
docker compose -f deploy/docker/compose.yaml run --rm -T nexhub --bootstrap < bootstrap.json
rm bootstrap.json
docker compose -f deploy/docker/compose.yaml up -d
```

O bootstrap é idempotente: rodar de novo só aplica migrações (o JSON pode ser `{}`).

## Vindo de uma versão com o serviço `intranet`

Até a 0.1.0-alpha.2 o serviço se chamava `intranet` e o volume `intranet-data`. Com os nomes novos
(`nexhub`/`nexhub-data`) o Compose cria um volume vazio, e os dados antigos ficam no volume antigo.
Copie-os uma vez, antes de subir a versão nova. O Compose prefixa o volume com o nome do projeto
(por padrão o da pasta, `docker`); confira com `docker volume ls`:

```sh
docker compose -f deploy/docker/compose.yaml down --remove-orphans
docker compose -f deploy/docker/compose.yaml create        # cria o volume docker_nexhub-data
docker run --rm -v docker_intranet-data:/de:ro -v docker_nexhub-data:/para node:26-slim \
  sh -c 'cp -a /de/. /para/'
docker compose -f deploy/docker/compose.yaml up -d
```

Confirme que o site e os backups estão lá antes de apagar o antigo (`docker volume rm docker_intranet-data`).

## HTTPS

O padrão do exemplo é `NEXHUB_TRANSPORT=proxy` atrás de um proxy reverso com TLS. Para TLS no próprio
contêiner, monte o certificado como somente leitura (ex.: `./tls:/tls:ro`) e use
`NEXHUB_TRANSPORT=https` com `NEXHUB_TLS_PFX=/tls/server.pfx` (ou `NEXHUB_TLS_CERT`/`NEXHUB_TLS_KEY`).
