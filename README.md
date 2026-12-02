# Modelo Intranet

Intranet auto-hospedada com painel administrativo e construtor visual de páginas, substituta do
site WordPress legado. Roda com **Node.js 26** e **SQLite embutido** (`node:sqlite`), sem
dependências nativas, no Windows e no Linux a partir do mesmo pacote.

> Estado: em desenvolvimento. Especificação 001 (Fundação): instalação, serviço, HTTPS, login do
> painel, faixas de IP, parâmetros de segurança, usuários, perfis com matriz de permissões e áreas
> prontos; backup, auditoria pelo painel e site público vêm nas próximas etapas.
> Detalhes em [specs/001-platform-foundation/](specs/001-platform-foundation/).

## Instalar (pacote)

1. Instale o Node.js 26 LTS para todos os usuários.
2. Extraia `modelo-intranet-<versão>.zip` fora de pastas de perfil: `C:\ModeloIntranet` no
   Windows (a conta do serviço não lê `C:\Users\...`), `/opt/modelo-intranet` no Linux.
3. Na pasta extraída, como **Administrador** (Windows) ou **root** (Linux):

   ```sh
   node setup.mjs
   ```

O assistente pergunta nome do site, porta, transporte (HTTPS com certificado próprio, atrás de
proxy, ou HTTP só para testes), endereço público, administrador e **senha de backup** (guarde-a:
sem ela nenhum backup pode ser restaurado). Ele registra o serviço com início automático e
reinício em falha: WinSW com a conta LocalService no Windows, systemd com usuário dedicado no
Linux.

| Comando                                                          | Para quê                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `node setup.mjs`                                                 | Instala ou, se já instalado, só atualiza o banco e o serviço (idempotente)   |
| `node setup.mjs install --update-tls --tls-pfx=...`              | Troca o certificado                                                          |
| `node setup.mjs service install\|uninstall\|start\|stop\|status` | Controla o serviço (`uninstall` preserva os dados)                           |
| `node setup.mjs doctor`                                          | Diagnóstico de Node, porta, certificado, permissões, disco e serviço         |
| `node setup.mjs reset-ip-ranges`                                 | Recuperação: volta as faixas de acesso ao painel às redes privadas           |
| `node setup.mjs reset-admin-password --user=...`                 | Recuperação: senha temporária para um administrador (troca no próximo login) |

Modo não interativo e demais opções: [quickstart](specs/001-platform-foundation/quickstart.md) e
[contracts/cli.md](specs/001-platform-foundation/contracts/cli.md). Docker (opcional):
[deploy/docker/README.md](deploy/docker/README.md).

## Desenvolver

```sh
npm ci
npm run dev       # servidor (8020) + Vite (5173); na 1ª vez imprime a senha do admin de dev
npm run check     # tipos + Biome + testes
npm run build && npm run test:e2e   # painel no navegador contra o build instalado (Playwright)
npm run test:a11y                   # axe (WCAG 2.1 A/AA) e teclado nas telas do painel
npm run package   # release/modelo-intranet-<versão>.zip
```

Na primeira vez, `npx playwright install chromium` baixa o navegador dos testes.

O fluxo de trabalho segue o spec-kit (`specs/`, `.specify/`). A CI roda `check` no Ubuntu e no
Windows, os testes E2E e de acessibilidade, gera o pacote e testa a instalação dele (inclusive
como serviço do Windows e em Docker).
