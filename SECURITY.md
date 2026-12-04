# Segurança

## Versões com suporte

| Versão          | Suporte                          |
| --------------- | -------------------------------- |
| `0.1.0-alpha.x` | Correções na próxima pré-release |
| anteriores      | Sem suporte                      |

As pré-releases (`-alpha`, `-beta`, `-rc`) servem para teste em ambiente controlado. Não as use
em produção com dados reais.

## Como reportar uma vulnerabilidade

**Não abra issue pública.** Use o
[aviso privado de segurança](https://github.com/Ep3rii/nexhub/security/advisories/new)
do GitHub. Ele fica visível só para os mantenedores. Inclua:

- a versão (está no nome do zip instalado) e o sistema (Windows ou Linux, Docker ou não);
- os passos para reproduzir e o impacto esperado (por exemplo: acesso sem permissão ou vazamento de dados);
- trechos de log **sem** senhas, cookies, chaves ou dados pessoais.

Respondemos em até 5 dias úteis com a avaliação e o prazo de correção. A correção sai numa nova
versão, citada no [CHANGELOG](CHANGELOG.md), seção "Segurança".

## O que já está no projeto

- Senhas com scrypt e política de tamanho mínimo e senhas comuns.
- Bloqueio por conta após tentativas erradas (não por IP, para que uma rede com NAT não bloqueie todos).
- Painel restrito a faixas de IP.
- Cookies `HttpOnly` e `SameSite=Strict`, token CSRF, CSP com nonce e cabeçalhos de segurança.
- HTTPS nativo.
- Permissões por perfil, verificadas no servidor em toda rota. Uma varredura automática testa cada
  rota sem sessão, sem permissão e com permissão.
- Auditoria das ações administrativas.
- Backups cifrados.
- Recuperação só local, no servidor: `node setup.mjs reset-ip-ranges` e `reset-admin-password`.

Detalhes nas decisões da [especificação 001](specs/001-platform-foundation/).
