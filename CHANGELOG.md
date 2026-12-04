# Histórico de versões

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/); versões seguem
[SemVer](https://semver.org/lang/pt-BR/). Versões com sufixo (`-alpha`, `-beta`, `-rc`) são
pré-releases para teste, não para produção.

A release no GitHub usa a seção da versão como notas (ver `.github/workflows/release.yml`).

## [Não lançado]

## [0.1.0-alpha.3] - 2026-12-04

Terceira pré-release: o produto passa a se chamar Nexhub, com nova identidade visual, e traz
as correções da revisão completa da especificação 001. Para testes em ambiente controlado.

### Alterado

- **O produto agora se chama Nexhub.** Repositório `Ep3rii/nexhub`; pacote `nexhub-<versão>.zip`; serviço `nexhub` no Windows e no Linux (usuário `nexhub`); imagem Docker `nexhub`. Nome padrão do site: "Nexhub".
- Nova identidade visual: logo, ícones do navegador e do app instalado (PWA), cores e fonte Inter no site e no painel.
- **Incompatível:** os identificadores internos também trocaram a sigla antiga "MI" por Nexhub: variáveis de ambiente `MI_*` passam a ser `NEXHUB_*` (ex.: `NEXHUB_DATA_DIR`, `NEXHUB_TRANSPORT`, `NEXHUB_PUBLIC_ORIGIN`); arquivos de backup passam a se chamar `nexhub-backup-<data>-<tipo>-<código>.nxbk` (marcadores internos `NXBK`/`NXSG`); o cookie de sessão passa a ser `nexhub_session` (quem estava logado entra de novo). Um `.env` escrito à mão ou um `compose.env` precisa ser ajustado.
- **Incompatível:** backups gerados até a 0.1.0-alpha.2 (do "Modelo Intranet") não podem ser restaurados nesta versão. Uma instalação anterior precisa ser reinstalada (o serviço tem outro nome): desinstale o serviço antigo com o `setup.mjs` da versão anterior antes de instalar esta.
- **Docker:** o serviço do `compose.yaml` passa a se chamar `nexhub` e o volume `nexhub-data` (antes `intranet`/`intranet-data`). Quem já usa precisa copiar os dados do volume antigo: veja `deploy/docker/README.md`.
- `node setup.mjs install --update-tls` agora também ativa HTTPS numa instalação que estava em HTTP, e reinicia o serviço no Windows para o certificado novo entrar em uso. Nova opção `--http-redirect-port` documentada.
- Restaurar um backup confere o arquivo inteiro (senha, blocos, assinatura) antes de responder: um arquivo inválido é recusado na hora, sem colocar o site em manutenção.
- O bloqueio após 5 senhas de backup erradas dura 15 minutos fixos, e a tela informa quanto falta.
- A auditoria registra também as recusas de permissão feitas pelos serviços (ex.: alterar um administrador sem ser administrador), de origem inválida, de token CSRF inválido e de troca de senha pendente. Um login com usuário inexistente fica registrado como "anônimo", sem o texto digitado.
- Painel: aviso de manutenção; mensagem e botão "Recarregar" quando uma tela não carrega; a tela de restauração não fica mais presa se a restauração falhar; formulários mostram os valores novos depois de um conflito de edição; os links do resumo de erros levam ao campo; listas mostram "Carregando…" e falhas de carga; downloads com erro mostram o aviso em vez de baixar um arquivo; exportação da auditoria avisa quando foi cortada; sair sem rede permite tentar de novo.
- O assistente de instalação sugere "Nexhub" como nome do site; `reset-*` sem privilégio sai com o código 2 e o comando a repetir.
- Encerrar o serviço durante um backup automático espera o backup terminar antes de fechar o banco.
- O bloqueio de login passa a ser só por conta (5 falhas em 15 minutos). Não há mais bloqueio por endereço de origem: numa rede em que todos saem pelo mesmo endereço, erros de pessoas diferentes bloqueavam o login de todos. O endereço de cada tentativa continua na auditoria.
- Downloads e exportações em andamento são interrompidos de forma limpa quando uma restauração começa, em qualquer tela.
- Ao trocar de tela no painel, o foco vai para o título da tela nova (leitores de tela anunciam a troca), também nas telas carregadas sob demanda.
- Respostas mais rápidas: permissões e configurações lidas uma vez por requisição e consultas do banco reaproveitadas.
- A inicialização não espera mais a verificação de backups encontrados no disco sem registro (verificados em segundo plano).
- Um backup enviado pelo painel é lido uma vez só (gravação, SHA-256 e assinatura na mesma passada) e passa a registrar o SHA-256 do arquivo.

## [0.1.0-alpha.2] - 2026-12-03

Segunda pré-release: completa a especificação 001 (backup, auditoria e site público) e o
acabamento. Para testes em ambiente controlado.

### Adicionado

- **Backup e restauração pelo painel (US4):**
  - backup cifrado automático (horário e retenção configuráveis) e manual, sem parar o site;
  - baixar, excluir e enviar backups, com selo de procedência ("verificado" quando foi gerado por esta instalação);
  - restauração com confirmação digitada e senha de backup; gera antes um backup de segurança e coloca o site em manutenção;
  - uma restauração interrompida (queda de energia, falha) é concluída ou desfeita na próxima inicialização;
  - troca da senha de backup no painel;
  - alerta quando o último backup automático falhou ou não há backup há mais de 2 dias.
- Script `scripts/bench-backup.mjs` para medir backup e restauração (SC-006).
- **Auditoria no painel (US5):** consulta somente leitura com filtros por período, usuário, ação, recurso e resultado; detalhes de cada evento; exportação em CSV (Excel em português); retenção automática de 365 dias. Ver a auditoria pode ser delegado pela matriz de perfis.
- **Site público provisório (US6):** página inicial com o nome do site e página "não encontrada"; nome do site editável no painel (Configurações → Site); site instalável como app (PWA) com ícone, que abre sem rede depois da primeira visita; favicon.

### Corrigido

- Acessibilidade: o foco agora entra nas janelas de confirmação e volta para o botão que as abriu; com uma janela aberta, o Tab não escapa para as notificações.
- Mensagens de validação que ainda saíam em inglês agora aparecem em português; datas e tamanhos de arquivo no formato brasileiro em todo o painel.
- A senha temporária gerada para um usuário não some mais da tela antes de ser anotada.
- Mudar o horário do backup automático vale na hora, sem reiniciar o serviço; a limpeza de backups antigos não roda depois de um backup que falhou.
- O instalador grava corretamente caminhos com apóstrofo no `.env` (ex.: uma pasta de usuário "O'Neil").

### Segurança

- Backups cifrados por arquivo (X25519 + HKDF + AES-256-GCM em blocos), assinados (Ed25519) e validados antes de qualquer mudança (tars com `..`, links ou arquivos fora do manifesto são recusados).
- 5 senhas de backup erradas em 15 minutos bloqueiam novas restaurações por 15 minutos.
- Exportação da auditoria protegida contra fórmulas de planilha e registrada na própria auditoria.
- Bloqueio de login não é mais contornável com tentativas simultâneas; senha atual errada na troca de senha conta como tentativa.
- Quem não é administrador não consegue redefinir senha, alterar ou excluir contas com permissões maiores que as suas, nem dar a si mesmo permissões que não tem.
- A restauração descarta do banco restaurado gatilhos e tabelas que não vêm do sistema; a revisão independente de segurança da criptografia do backup está registrada.
- No Linux, a troca para a conta do serviço remove os grupos do root.

### Documentação

- README com operação, backup e restauração e solução de problemas; `docs/arquitetura.md`; pasta `LICENSES/` no pacote.

## [0.1.0-alpha.1] - 2026-12-02

Primeira pré-release da especificação 001 (Fundação), para testes em ambiente controlado.

### Adicionado

- **Instalação e serviço (US1):**
  - `setup.mjs` com assistente e modo não interativo; é idempotente e desfaz a primeira instalação se ela falhar.
  - Serviço do Windows (WinSW, conta LocalService) e systemd com usuário dedicado.
  - HTTPS nativo com certificado PFX ou PEM; `doctor` para diagnóstico.
  - Pacote zip único para Windows e Linux e imagem Docker opcional.
- **Acesso ao painel (US2):**
  - Login com mensagem genérica e bloqueio por conta e por IP.
  - Troca de senha obrigatória e voluntária, com política de tamanho e senhas comuns.
  - Faixas de IP para o painel, com recusa de bloquear a si mesmo.
  - Parâmetros de segurança configuráveis.
  - Recuperação local com `reset-ip-ranges` e `reset-admin-password`.
- **Usuários, perfis e áreas (US3):**
  - Cadastro de usuários com senha temporária e troca obrigatória no primeiro acesso.
  - Perfis com matriz recurso × ação (Nenhum, Próprios ou Todos) e restrição por área.
  - Áreas que podem ser desativadas; área em uso não pode ser excluída.
- Painel administrativo em pt-BR com menu conforme as permissões e aviso de conexão sem HTTPS.

### Segurança

- Senhas com scrypt, cookies `HttpOnly`/`SameSite=Strict`, CSRF e CSP com nonce.
- Toda rota é testada sem sessão, sem permissão e com permissão.
- Proteções do administrador:
  - O último administrador não pode ser removido.
  - Quem não é administrador não altera contas de administrador.
  - Quem não é administrador só concede permissões que já tem e não altera o próprio perfil.
- Alterações administrativas registradas na auditoria, com o resumo do que mudou.

[Não lançado]: https://github.com/Ep3rii/nexhub/compare/v0.1.0-alpha.3...HEAD
[0.1.0-alpha.3]: https://github.com/Ep3rii/nexhub/releases/tag/v0.1.0-alpha.3
[0.1.0-alpha.2]: https://github.com/Ep3rii/nexhub/releases/tag/v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/Ep3rii/nexhub/releases/tag/v0.1.0-alpha.1
