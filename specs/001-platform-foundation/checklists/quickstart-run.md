# Roteiro de validação manual da especificação 001 (T115)

Roteiro passo a passo para validar a próxima pré-release, `0.1.0-alpha.3`, em máquinas virtuais
limpas. A `0.1.0-alpha.2` ainda tem o nome antigo e não serve: gere e publique a `0.1.0-alpha.3`
antes de começar. Cada cenário segue o [quickstart](../quickstart.md).

- **Como registrar:** marque cada caixa e anote o resultado na coluna "Anotações". Em caso de
  falha, anote o que apareceu na tela, o **código de referência** (se houver) e o arquivo de log
  do dia em `data/logs/`.
- **O que já está automatizado** (roda a cada push no CI, sem precisar de VM): os cenários 9
  (parte automática), 15 e 16, além de versões automatizadas dos cenários 6, 7, 8, 11, 12, 14
  e 18. O cenário 13 **não** roda no CI: rode `npm run bench:backup` à mão (ver a tabela). Mesmo
  assim, este roteiro repete os principais no ambiente real.

## Preparação

- [ ] **FR-070 (independência do legado):** no código-fonte da versão,
  `git grep -n -i -E "\bmi_|mibk|misg|modelo" -- . ":!*.md"` não encontra nomes, prefixos nem
  estruturas do sistema legado nem a sigla antiga. Os documentos (`*.md`) ficam de fora porque
  explicam a substituição e o histórico; o único acerto esperado é o teste que garante que um
  backup com a assinatura antiga (`MIBK`) é recusado.
- [ ] Uma VM **Windows Server 2019 ou mais novo**, limpa, com o **Node.js 26 LTS** instalado
      "para todos os usuários".
- [ ] Uma VM **Debian 12 ou Ubuntu 24.04**, limpa, com o Node.js 26 (pacote oficial
      `nodesource` ou binário em `/usr/local/bin`).
- [ ] Uma terceira máquina na mesma rede, para testar o acesso de "fora" (cenário 8).
- [ ] O pacote `nexhub-<versão>.zip` e o `.sha256`, baixados da página de releases.
- [ ] Conferir o hash:
  - Windows: `Get-FileHash nexhub-<versão>.zip -Algorithm SHA256`;
  - Linux: `sha256sum -c nexhub-<versão>.zip.sha256`.
- [ ] Um cronômetro, para os cenários 1 e 9.
- [ ] Para o cenário 5: um certificado de teste `.pfx` com senha, emitido para o nome da VM.

Senhas sugeridas para o teste (anote as que usar):

- administrador: `girassol-azul-na-janela-9`;
- backup: `backup-teste-frase-longa-31`.

## Instalação e serviço (US1)

| # | Passos | Esperado | OK? | Anotações |
|---|---|---|---|---|
| 1 | **Windows.** Inicie o cronômetro. Extraia o zip em `C:\Nexhub`. Abra o PowerShell **como Administrador** nessa pasta e rode `node setup.mjs`. Responda ao assistente: transporte HTTP, porta 8020, endereço `http://<nome-da-vm>:8020`. Pare o cronômetro quando `http://<nome-da-vm>:8020/` mostrar o nome do site. | O serviço `nexhub` aparece rodando em `services.msc`, com início automático; a página mostra o nome do site; menos de **10 min** no total | [ ] | Tempo: |
| 2 | **Linux.** Extraia em `/opt/nexhub` e rode `sudo node setup.mjs` com as mesmas respostas. Depois rode `systemctl status nexhub`. | Status `active (running)`; o site responde | [ ] | |
| 3 | Reinicie as duas VMs. Assim que o login no sistema operacional aparecer, abra o site. | O site responde em menos de **1 min** | [ ] | Win: · Linux: |
| 4 | Rode `node setup.mjs` de novo nas duas. Depois confira se o administrador ainda entra com a mesma senha. | Só oferece reconfigurar o serviço; não pede nem troca senhas; os dados continuam | [ ] | |
| — | `node setup.mjs doctor` nas duas | Nada em vermelho | [ ] | |

## Acesso ao painel (US2)

| # | Passos | Esperado | OK? | Anotações |
|---|---|---|---|---|
| 5 | **HTTPS (Windows):** volte a VM ao snapshot limpo, ou rode `node setup.mjs service uninstall` e use outra pasta. Rode `node setup.mjs` e escolha: transporte **https**, certificado **pfx** (informe o arquivo e a senha), "Redirecionar a porta 80" = **sim**, endereço `https://<nome-da-vm>:8020`. Para trocar o certificado depois: `node setup.mjs install --update-tls --tls-pfx=...`. Abra `http://<vm>/` e depois `https://<vm>:8020/#/admin`. Entre e veja o cookie no navegador (F12 → Aplicativo → Cookies). | O HTTP redireciona para o HTTPS; o cookie se chama `__Host-nexhub_session`, com `Secure`; o aviso de "conexão sem criptografia" some | [ ] | |
| 6 | No login do painel, erre a senha 6 vezes seguidas. | A 6ª tentativa diz que o acesso está bloqueado (sem dizer se o usuário existe); o evento aparece em **Auditoria** | [ ] | |
| 7 | Espere o bloqueio passar (15 min), ou teste com outra conta. Entre em dois navegadores e troque a senha em um deles (**Trocar senha**). | O outro navegador volta para o login na próxima ação | [ ] | |
| 8 | Em **Configurações → Acesso ao painel**, deixe só `127.0.0.1/32`; o painel avisa se isso bloquearia você. Pela terceira máquina, abra `/#/admin` e depois `/#/`. No servidor, rode `node setup.mjs reset-ip-ranges`. | O painel é recusado pela outra máquina, mas o site (`#/`) abre; depois do reset, o painel volta a abrir | [ ] | |

## Usuários e perfis (US3)

| # | Passos | Esperado | OK? | Anotações |
|---|---|---|---|---|
| 9 | Inicie o cronômetro. Sem consultar nada: crie um perfil "Comunicação" com "Usuários: Ver" e cadastre a usuária "ana.teste" com esse perfil. Pare o cronômetro. Depois entre como ana.teste. | Tarefa em menos de **3 min** na primeira tentativa. Ana troca a senha no 1º acesso, vê só **Início** e **Usuários**, e não consegue alterar ninguém | [ ] | Tempo: |
| 10 | Como administrador, tente desativar ou excluir o único administrador. | Recusado, com a mensagem de que é o último administrador | [ ] | |

## Backup (US4)

| # | Passos | Esperado | OK? | Anotações |
|---|---|---|---|---|
| 11 | Crie o usuário "x.teste". Em **Backups**, clique em **Gerar backup agora**. Exclua x.teste. **Troque a senha de backup**. Restaure o backup com a senha **nova**. | x.teste volta; todos precisam entrar de novo; aparece um backup "Segurança"; em **Auditoria**, a exclusão de x.teste continua registrada | [ ] | |
| 12 | Tente restaurar com a senha errada. Depois baixe um backup, troque alguns bytes no meio do arquivo (ou use um arquivo qualquer renomeado para `.nxbk`) e envie-o em **Enviar arquivo**. | Senha errada: "Senha de backup incorreta", sem manutenção. Arquivo adulterado: recusado como inválido. Nada muda | [ ] | |
| 13 | Na máquina de desenvolvimento: `npm run bench:backup`. | Backup e restauração de 1 GB, cada um com menos de 5 min | [ ] | Backup: · Restauração: |
| 20 | **Queda (Linux):** comece uma restauração e, assim que o site entrar em manutenção, rode `sudo systemctl kill -s KILL nexhub`. Suba o serviço de novo. Repita no Windows com `taskkill /F /IM node.exe`. | O serviço volta sozinho; site e painel funcionam; usuários e arquivos são todos do mesmo momento (o de antes ou o do backup, nunca uma mistura); a auditoria registra a restauração | [ ] | |

## Auditoria e site (US5, US6)

| # | Passos | Esperado | OK? | Anotações |
|---|---|---|---|---|
| 14 | Em **Auditoria**, filtre pelo seu usuário e clique em **Exportar CSV**. Abra o arquivo no Excel. | Aparecem os eventos dos cenários acima, com o resultado certo; os acentos aparecem corretos no Excel | [ ] | |
| 18 | No Chrome ou Edge, abra `/#/` → ícone "Instalar app". Abra o app instalado. Em F12 → Aplicativo → Armazenamento em cache, confira o conteúdo. Depois desligue a rede da máquina e abra o app de novo. | O app instala com o ícone azul e abre o site; o cache tem só arquivos do site público (nenhum `/api` nem tela do painel); sem rede, o app abre com o nome do site | [ ] | |
| — | Em **Configurações → Site**, troque o nome do site. | A página inicial e o título da aba mostram o nome novo | [ ] | |

## Opcionais

| # | Passos | Esperado | OK? | Anotações |
|---|---|---|---|---|
| 17 | **Docker:** siga `deploy/docker/README.md` (`compose.env`, bootstrap, `up -d`). | Mesmo comportamento do cenário 1; `docker ps` mostra `healthy` | [ ] | |
| 19 | **Atrás de proxy:** reinstale com `--transport=proxy --public-origin=https://intranet.local --trusted-proxies=<IP do proxy>`. Coloque um nginx ou IIS com TLS na frente. Entre pelo proxy. Depois envie direto ao servidor uma requisição com `X-Forwarded-For: 10.9.9.9`. | O login funciona; o cookie é `__Host-nexhub_session`, com `Secure`; o HSTS está presente; o `X-Forwarded-For` enviado direto é ignorado (a auditoria mostra o IP real) | [ ] | |

## Resultado

| VM | Data | Executado por | Cenários OK | Falhas (nº e resumo) |
|---|---|---|---|---|
| Windows Server | | | | |
| Linux | | | | |

Quando terminar, envie este arquivo preenchido (ou só as falhas) para que eu corrija o que for
preciso antes de fechar a especificação 001.
