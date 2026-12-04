# Feature Specification: Fundação da Plataforma

**Feature Branch**: `001-platform-foundation`

**Created**: 2026-12-02

**Status**: Draft

**Input**: User description: "Fundação da plataforma Nexhub: instalação única em Windows e Linux (comando de setup que gera configuração e segredos, cria o administrador inicial e registra o serviço), banco de dados embutido, HTTPS nativo ou atrás de proxy, painel administrativo acessível somente por #/admin com login de contas locais (bloqueio por tentativas, sessão segura, troca de senha, logout), gestão de usuários e perfis com matriz de permissões por recurso (ver/criar/editar/excluir/publicar), registro de auditoria das ações administrativas e backup embutido agendado (banco + arquivos enviados) com retenção configurável, download e restauração pelo painel. O site público em #/ nesta fase mostra apenas uma página provisória com o nome do site. Sem vínculo com o sistema legado."

## Clarifications

### Session 2026-12-02

- Q: A matriz de permissões deve diferenciar "apenas os próprios itens" de "todos os itens"? → A: Sim, e também por área: cada ação tem alcance Nenhum/Próprios/Todos, opcionalmente restrito a um conjunto de áreas.
- Q: Os arquivos de backup devem ser criptografados? → A: Sim, com uma senha de backup definida pelo administrador; restaurar exige essa senha.
- Q: O acesso ao painel deve poder ser restrito a faixas de IP da rede interna? → A: Sim, configurável; padrão = redes privadas e localhost; o site público continua aberto.
- Q: Os padrões de segurança de login estão adequados? → A: Manter os padrões e torná-los configuráveis pelo administrador dentro de limites seguros.
- Q: Como cifrar backups automáticos sem guardar a senha de backup? → A: Par de chaves da instalação: chave pública cifra sem senha; chave privada guardada cifrada pela senha de backup (aprovado em 2026-12-02 após a 4ª análise).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Instalar e colocar no ar (Priority: P1)

O responsável técnico baixa o pacote da aplicação em um servidor Windows ou Linux que tem
apenas o runtime exigido instalado e executa um único comando de instalação. O assistente
pergunta o nome do site, a porta, se haverá HTTPS (e onde está o certificado) e os dados do
primeiro administrador. Ao final, a aplicação está rodando como serviço do sistema operacional,
inicia sozinha após reinicialização do servidor, e o site provisório responde no endereço
configurado.

**Why this priority**: sem instalação não existe produto; é também a principal promessa
(diminuir instalações em relação ao sistema anterior).

**Independent Test**: em uma máquina Windows limpa e em uma Linux limpa, executar o comando de
instalação, reiniciar o servidor e abrir o endereço no navegador: o site provisório aparece e o
login do administrador funciona.

**Acceptance Scenarios**:

1. **Given** um servidor com apenas o runtime exigido, **When** o responsável executa o comando
   de instalação e responde ao assistente, **Then** a aplicação passa a rodar como serviço e o
   site provisório responde no endereço e porta informados.
2. **Given** a instalação concluída, **When** o servidor é reiniciado, **Then** a aplicação volta
   a responder sem intervenção manual.
3. **Given** a instalação, **When** ela termina, **Then** os segredos foram gerados
   aleatoriamente, ficam apenas na configuração local e não aparecem na saída do terminal
   (exceto a confirmação de que foram criados).
4. **Given** uma instalação já existente, **When** o comando de instalação é executado de novo,
   **Then** ele não sobrescreve dados nem segredos existentes e oferece apenas reconfigurar
   o serviço.
5. **Given** um certificado informado na instalação, **When** o site é acessado, **Then** ele
   responde por HTTPS; **Given** a opção "atrás de proxy", **Then** a aplicação respeita o
   endereço e o protocolo originais informados pelo proxy confiável.

---

### User Story 2 - Entrar e sair do painel com segurança (Priority: P1)

Um usuário cadastrado acessa `#/admin`, informa usuário e senha e entra no painel. Ele pode
trocar a própria senha e sair. Tentativas erradas repetidas bloqueiam temporariamente o login.
Quem não está autenticado nunca vê nenhum dado do painel.

**Why this priority**: todo o restante do painel depende de autenticação segura.

**Independent Test**: com o administrador criado na instalação, entrar, trocar a senha, sair,
tentar senha errada repetidamente e confirmar o bloqueio.

**Acceptance Scenarios**:

1. **Given** um usuário ativo, **When** informa credenciais corretas em `#/admin`, **Then** entra
   no painel e vê apenas os itens de menu que suas permissões permitem.
2. **Given** 5 tentativas erradas para a mesma conta em 15 minutos,
   **When** ocorre nova tentativa, **Then** o login é recusado por 15 minutos com mensagem
   genérica, sem revelar se o usuário existe.
3. **Given** um usuário logado, **When** troca a senha informando a senha atual, **Then** a nova
   senha passa a valer e todas as suas outras sessões são encerradas.
4. **Given** um usuário logado, **When** clica em sair, **Then** a sessão é invalidada no
   servidor e voltar com o navegador não reabre o painel.
5. **Given** uma sessão sem uso por 8 horas, **When** o usuário tenta agir, **Then** precisa
   entrar novamente.
6. **Given** um visitante não autenticado, **When** chama diretamente qualquer operação do
   painel, **Then** recebe recusa, independentemente da rota da interface.
7. **Given** um usuário marcado para trocar a senha no próximo acesso, **When** entra, **Then**
   só consegue usar o painel após definir uma nova senha.
8. **Given** faixas permitidas configuradas, **When** alguém de fora delas tenta entrar no
   painel, mesmo com credenciais corretas, **Then** o acesso é recusado e o site público
   continua acessível para essa origem.

---

### User Story 3 - Gerenciar usuários e perfis com permissões (Priority: P2)

O administrador cria perfis (ex.: "Comunicação", "RH") e define, numa matriz, para cada recurso
do sistema, se o perfil pode ver, criar, editar, excluir e publicar. Depois cadastra usuários,
atribui um perfil, desativa ou reativa contas e redefine senhas.

**Why this priority**: permite delegar a manutenção do site com segurança; os recursos das
próximas fases (páginas, notícias, pessoas, mídia) se registram nesta matriz.

**Independent Test**: criar um perfil só com "ver usuários", criar um usuário com esse perfil,
entrar com ele e confirmar que consegue listar mas não criar, editar ou excluir usuários.
Os alcances Próprios e por área são verificados por testes automatizados com um recurso de
conteúdo de teste, já que os recursos reais de conteúdo chegam nas fases seguintes.

**Acceptance Scenarios**:

1. **Given** o administrador, **When** cria um perfil e marca permissões na matriz, **Then** os
   usuários desse perfil passam a ter exatamente essas permissões já na próxima ação.
2. **Given** um usuário sem a permissão "excluir" em um recurso, **When** tenta excluir (pela
   interface ou chamada direta), **Then** a operação é recusada e registrada na auditoria.
3. **Given** o perfil "Administrador", **When** alguém tenta editá-lo ou excluí-lo, **Then** a
   operação é recusada; ele sempre tem todas as permissões.
4. **Given** um único administrador ativo, **When** tenta se desativar, trocar o próprio perfil
   ou ser excluído, **Then** a operação é recusada para não deixar o sistema sem administrador.
5. **Given** um usuário desativado, **When** tenta entrar, **Then** o login é recusado e suas
   sessões ativas são encerradas no momento da desativação.
6. **Given** o administrador, **When** redefine a senha de um usuário, **Then** o sistema gera
   uma senha temporária exibida uma única vez e exige troca no próximo acesso.
7. **Given** um perfil com usuários vinculados, **When** o administrador tenta excluí-lo, **Then**
   precisa antes mover esses usuários para outro perfil.
8. **Given** um perfil com "editar: Próprios" restrito à área RH, **When** um usuário desse
   perfil tenta editar um item que criou na área Comunicação, ou um item de outro usuário na
   área RH, **Then** a operação é recusada; editar um item próprio da área RH é permitido.
9. **Given** um usuário que muda de perfil ou cujas áreas permitidas são reduzidas, **When**
   faz a próxima ação, **Then** as novas regras já valem, sem precisar sair e entrar.

---

### User Story 4 - Backup e restauração pelo painel (Priority: P2)

O administrador define o horário do backup automático diário e quantos dias manter. A
aplicação gera cópias consistentes do banco e dos arquivos enviados. Pelo painel ele vê a lista
de backups, gera um backup sob demanda, baixa qualquer um e restaura um backup (da lista ou
enviado do computador).

**Why this priority**: protege os dados desde o primeiro dia e elimina scripts externos de
agendamento.

**Independent Test**: criar um usuário, gerar backup, excluir o usuário, restaurar o backup e
confirmar que o usuário voltou.

**Acceptance Scenarios**:

1. **Given** um horário configurado, **When** chega o horário, **Then** um backup completo é
   gerado sem interromper o site e aparece na lista com data, tamanho e status.
2. **Given** a retenção de N dias, **When** um backup automático conclui, **Then** backups
   automáticos mais antigos que N dias são removidos; backups manuais, de segurança e enviados só saem por exclusão
   explícita.
3. **Given** um backup da lista ou um arquivo enviado, **When** o administrador confirma a
   restauração digitando a palavra de confirmação e a senha de backup, **Then** o sistema primeiro gera um backup de
   segurança do estado atual, depois restaura banco e arquivos, e todos os usuários precisam
   entrar novamente.
4. **Given** um backup criptografado, **When** o administrador informa uma senha de backup
   errada na restauração, **Then** a restauração é recusada sem alterar nada e a tentativa é
   registrada na auditoria.
5. **Given** um arquivo enviado que não é um backup válido desta aplicação (corrompido,
   adulterado ou de versão incompatível mais nova), **When** se tenta restaurá-lo, **Then** a
   restauração é recusada sem alterar nada.
6. **Given** uma falha durante a geração do backup, **When** ela ocorre, **Then** o backup fica
   marcado como falho, nenhum arquivo parcial permanece como válido e o evento é registrado.
7. **Given** um usuário que não é administrador, **When** tenta listar, baixar ou restaurar
   backups, **Then** é recusado, mesmo que tenha outras permissões.

---

### User Story 5 - Consultar a auditoria (Priority: P3)

O administrador consulta um histórico de ações administrativas — quem fez o quê, quando,
de onde e com qual resultado — filtrando por usuário, ação, recurso e período.

**Why this priority**: rastreabilidade é importante, mas o sistema funciona sem a tela de
consulta (o registro em si é obrigatório desde a P1).

**Independent Test**: realizar login, criar e excluir um usuário e ver os três eventos na tela
de auditoria com filtros funcionando.

**Acceptance Scenarios**:

1. **Given** qualquer ação administrativa (login, logout, falha de login, criação, alteração,
   exclusão, publicação, troca de permissões, backup, restauração), **When** ela ocorre,
   **Then** um registro é criado com data/hora, usuário, endereço de origem, ação, recurso,
   identificador do item e resultado.
2. **Given** a tela de auditoria, **When** o administrador filtra por período e usuário, **Then**
   vê apenas os registros correspondentes, do mais recente para o mais antigo, paginados.
3. **Given** um registro de auditoria, **When** qualquer usuário tenta alterá-lo ou excluí-lo
   pelo painel, **Then** não existe operação para isso; apenas a rotina de retenção remove
   registros com mais de 365 dias.

---

### User Story 6 - Site público provisório (Priority: P3)

Qualquer pessoa da rede acessa o endereço do site e vê uma página provisória com o nome do
site definido na instalação, sem nenhum link para o painel.

**Why this priority**: valida o serviço no ar e prepara a fase 002 (construtor visual).

**Independent Test**: acessar `#/` sem login e ver o nome do site; confirmar que a página não
contém link nem código do painel.

**Acceptance Scenarios**:

1. **Given** o site instalado, **When** um visitante acessa a raiz, **Then** vê o nome do site
   numa página provisória acessível e responsiva.
2. **Given** a página pública, **When** se inspeciona o conteúdo entregue, **Then** não há link
   visível para `#/admin` nem o código da interface do painel.
3. **Given** um endereço de interface inexistente, **When** acessado, **Then** o visitante vê uma
   página "não encontrada" amigável.

---

### Edge Cases

- A porta escolhida na instalação já está em uso: o instalador avisa e pede outra antes de
  registrar o serviço.
- O certificado informado é inválido, expirado ou não corresponde à chave: o instalador (e a
  aplicação na inicialização) recusa com mensagem clara, sem iniciar em HTTP silenciosamente.
- O instalador roda sem privilégio para registrar serviço: ele conclui a configuração e informa
  o comando exato a executar com privilégio.
- O disco fica sem espaço durante o backup: o backup falha de forma limpa e o administrador vê
  o aviso no painel.
- O horário de backup cai enquanto um backup manual está em andamento: apenas um backup roda
  por vez; o agendado aguarda ou é pulado e registrado.
- Dois administradores editam a mesma matriz de permissões ao mesmo tempo: a segunda gravação
  baseada em versão desatualizada é recusada com aviso para recarregar.
- O relógio do servidor muda (horário de verão, ajuste manual): o backup diário não roda duas
  vezes no mesmo dia.
- Atrás de proxy, a origem considerada para as faixas permitidas é a informada pelo proxy
  confiável; sem proxy configurado, informações de origem enviadas pelo cliente são ignoradas.
- Restauração de um backup gerado por versão mais antiga da aplicação: é aceita e os dados são
  atualizados para a estrutura atual antes de o site voltar.
- Usuário tenta entrar com nome de usuário com maiúsculas/minúsculas diferentes: o nome de
  usuário é comparado sem diferenciar maiúsculas.
- Senha fraca: recusada conforme FR-016.

## Requirements *(mandatory)*

### Functional Requirements

**Instalação e operação**

- **FR-001**: O sistema MUST ser distribuído como um único pacote, idêntico para Windows e
  Linux, cujo único pré-requisito é o runtime da aplicação.
- **FR-002**: O instalador MUST, em um único comando interativo (com alternativa não
  interativa por parâmetros), coletar nome do site, porta, modo de transporte (HTTP, HTTPS
  nativo com certificado, ou atrás de proxy confiável), diretório de dados, dados do primeiro
  administrador e a senha de backup.
- **FR-003**: O instalador MUST gerar segredos aleatórios, gravar a configuração local com
  acesso restrito ao usuário do serviço e nunca exibir os segredos.
- **FR-004**: O instalador MUST registrar a aplicação como serviço do sistema operacional com
  início automático e reinício em caso de falha, executando com conta sem privilégios
  administrativos.
- **FR-005**: O instalador MUST ser idempotente: reexecução não sobrescreve dados, segredos nem
  o administrador existente.
- **FR-006**: O sistema MUST guardar todos os dados mutáveis (banco, arquivos enviados, backups,
  registros de execução) em um único diretório de dados configurável.
- **FR-007**: O sistema MUST manter o banco de dados embutido, sem servidor de banco separado.
- **FR-008**: O sistema MUST oferecer um comando de desinstalação do serviço que preserve o
  diretório de dados.
- **FR-009**: O sistema MUST disponibilizar uma verificação de saúde (está no ar, banco
  acessível, espaço em disco) consultável sem autenticação, sem expor dados internos.

**Autenticação e sessão**

- **FR-010**: O painel MUST ser oferecido apenas na rota de interface `#/admin`; o site público
  MUST NOT conter link para ele.
- **FR-010a**: O login do painel e todas as operações do painel MUST ser aceitos apenas de
  origens dentro das faixas de endereços permitidas, configuráveis pelo administrador (padrão:
  faixas de redes privadas e a própria máquina). Fora delas, a resposta é recusa genérica,
  registrada na auditoria; o site público (inclusive o login do site para páginas "somente com
  login", que não dá acesso ao painel, ver especificação 002, FR-037b) e a verificação de saúde
  não são afetados. (Emenda documental de 2026-12-04, decorrente da P10 da especificação 002.)
- **FR-010b**: Ao alterar as faixas permitidas, o sistema MUST recusar uma configuração que
  bloqueie a origem do próprio administrador que está salvando, e MUST oferecer pelo
  instalador um meio local de redefinir as faixas para o padrão em caso de bloqueio.
- **FR-011**: Usuários MUST se autenticar com nome de usuário e senha de conta local.
- **FR-012**: O sistema MUST armazenar senhas apenas na forma de resumo com sal individual e
  algoritmo resistente a força bruta.
- **FR-013**: O sistema MUST, com os parâmetros padrão (ver FR-016a), bloquear o login por
  15 minutos contados a partir da 5ª falha ocorrida dentro de 15 minutos, por conta. Não há
  bloqueio por endereço de origem (decisão de 2026-12-04): numa rede em que todos saem pelo mesmo
  endereço (NAT), erros de pessoas diferentes bloqueariam o login de todos; o endereço de cada
  tentativa continua registrado na auditoria. Durante o bloqueio, tentativas são recusadas sem verificar a senha e não
  prolongam nem reiniciam o bloqueio. Mensagens e tempo de resposta MUST NOT revelar se a
  conta existe.
- **FR-014**: Sessões MUST ser mantidas no servidor, expirar após o tempo de inatividade e a
  duração máxima configurados (padrão 8 horas e 7 dias, ver FR-016a), e ser invalidadas no
  logout, na troca de senha, na desativação da conta e na restauração de backup.
- **FR-015**: O sistema MUST proteger toda operação que altera estado contra requisições
  forjadas a partir de outros sites.
- **FR-016**: Senhas MUST ter o tamanho mínimo configurado (padrão 12 caracteres) e não
  constar de lista de senhas comuns.
- **FR-016a**: Administradores MUST poder ajustar, no painel, os parâmetros de segurança de
  login dentro destes limites (padrão entre parênteses): inatividade da sessão de 15 min a
  24 h (8 h); duração máxima da sessão de 1 h a 30 dias (7 dias); tentativas antes do
  bloqueio de 3 a 10 (5); janela de contagem e duração do bloqueio de 5 a 60 min (15 min);
  tamanho mínimo da senha de 10 a 64 caracteres (12). Valores fora dos limites MUST ser
  recusados; toda alteração é registrada na auditoria e vale a partir da próxima ação (novas
  regras de senha valem na próxima troca de senha).
- **FR-017**: Usuários MUST poder trocar a própria senha informando a atual.
- **FR-018**: A recuperação de senha esquecida MUST ser feita por um administrador, que gera
  uma senha temporária de uso único com troca obrigatória no próximo acesso; não há
  recuperação por e-mail nesta fase.

**Usuários, perfis e permissões**

- **FR-020**: Administradores MUST poder criar, editar, desativar, reativar e excluir usuários
  (nome, nome de usuário, e-mail opcional, perfil, status).
- **FR-021**: Cada usuário MUST ter exatamente um perfil.
- **FR-022**: O sistema MUST oferecer o perfil fixo "Administrador", com todas as permissões,
  não editável nem excluível, e permitir perfis personalizados.
- **FR-023**: Cada perfil personalizado MUST ter uma matriz de permissões por recurso, com as
  ações ver, criar, editar, excluir e publicar (publicar só para recursos publicáveis). Para
  cada ação, o alcance MUST ser um de: **Nenhum**, **Próprios** (itens criados pelo próprio
  usuário) ou **Todos**; recursos que não têm dono (ex.: perfis, auditoria) admitem só Nenhum ou
  Todos.
- **FR-023a**: Para recursos de conteúdo vinculados a uma área, cada permissão MUST poder ser
  restrita a um conjunto de áreas ou valer explicitamente para todas as áreas; remover ou
  desativar uma área nunca pode ampliar o alcance de uma permissão. Um usuário só vê,
  cria, edita, exclui ou publica itens que satisfaçam ao mesmo tempo o alcance e as áreas
  permitidas.
- **FR-023b**: Administradores MUST poder cadastrar, renomear e desativar **áreas** (ex.: RH,
  Comunicação). Uma área com itens vinculados ou referenciada por alguma permissão não pode
  ser excluída, apenas desativada; áreas desativadas não aparecem para seleção em novos itens.
- **FR-024**: Os recursos da matriz MUST ser fornecidos pelos módulos do sistema; nesta fase:
  usuários, perfis, áreas e auditoria (na matriz); configurações do sistema e backup
  (exclusivos do Administrador, fora da matriz). Módulos futuros acrescentam seus recursos sem
  alterar permissões já existentes: um recurso novo começa com alcance Nenhum para todos os
  perfis personalizados, exceto os alcances padrão que o próprio módulo declara para os perfis
  de exemplo Editor e Autor, aplicados uma única vez, quando o recurso aparece pela primeira
  vez.
- **FR-025**: Toda operação MUST ter a permissão verificada no servidor, a cada requisição.
- **FR-026**: O painel MUST mostrar apenas menus e botões permitidos ao usuário.
- **FR-027**: O sistema MUST impedir que o último administrador ativo seja desativado,
  excluído ou rebaixado.
- **FR-028**: Backup, restauração e configurações do sistema MUST ser exclusivos do perfil
  Administrador.
- **FR-029**: O sistema MUST vir com dois perfis personalizados de exemplo editáveis, "Editor"
  e "Autor". Cada módulo de conteúdo futuro declara os alcances padrão desses perfis (diretriz:
  Editor com Todos em todas as ações e áreas; Autor com ver Todos, criar Todos, editar e excluir
  Próprios, publicar Nenhum; `create` só tem Nenhum/Todos), aplicados conforme FR-024. Nesta fase, sem recursos de conteúdo,
  eles só podem ver os próprios dados de conta e trocar a própria senha.

**Auditoria**

- **FR-030**: O sistema MUST registrar toda ação administrativa e todo evento de
  autenticação com: data/hora, usuário (ou "anônimo"), endereço de origem, ação, recurso,
  identificador do item, resultado (sucesso/recusa/erro) e resumo das alterações sem dados
  sensíveis (senhas e segredos nunca registrados).
- **FR-031**: Registros de auditoria MUST ser somente leitura no painel e mantidos por 365
  dias.
- **FR-032**: Usuários com permissão de ver auditoria (o Administrador sempre; outros perfis
  se a matriz conceder) MUST poder filtrar a auditoria por período, usuário, ação,
  recurso e resultado, com paginação e exportação em CSV.

**Backup e restauração**

- **FR-040**: O sistema MUST gerar backups completos (banco + arquivos enviados) consistentes,
  sem parar o site.
- **FR-041**: Administradores MUST poder configurar horário diário do backup automático
  (padrão 02:00), retenção em dias (padrão 14) e ativar/desativar o agendamento.
- **FR-042**: Administradores MUST poder gerar backup sob demanda, listar, baixar e excluir
  backups.
- **FR-042a**: Todo backup MUST ser criptografado com uma **senha de backup** definida pelo
  administrador na instalação (ou no painel), com no mínimo 12 caracteres. Backups
  automáticos, manuais e de segurança MUST ser gerados sem que a senha seja digitada, e MUST
  NOT poder ser decifrados sem ela: o sistema guarda uma chave de cifragem pública e a chave de
  decifragem protegida pela senha, nunca a senha nem a chave de decifragem em forma legível.
  Restaurar MUST exigir que a senha de backup seja digitada.
- **FR-042b**: O administrador MUST poder trocar a senha de backup informando a atual
  (obrigatória). Após a troca, todos os backups gerados por esta instalação passam a ser
  restaurados com a senha nova; backups vindos de outra instalação continuam exigindo a senha
  vigente na origem quando foram gerados. O painel MUST avisar, na definição e na troca, que backups ficam
  irrecuperáveis se a senha for perdida.
- **FR-043**: Cada backup MUST conter identificação da versão da aplicação e verificação de
  integridade; restaurações MUST recusar arquivos inválidos, adulterados ou de versão mais nova.
- **FR-043a**: Backups gerados pela instalação MUST ser assinados de forma que um arquivo
  forjado ou vindo de outra origem seja identificado como "não verificado"; restaurar um
  backup não verificado MUST exigir confirmação explícita adicional do administrador.
- **FR-044**: A restauração MUST exigir confirmação explícita, gerar antes um backup de
  segurança, colocar o site em manutenção durante o processo, invalidar todas as sessões e
  registrar o evento. Registros de auditoria gerados depois do backup restaurado MUST ser
  preservados, e uma interrupção no meio da restauração (queda de energia, falha) MUST ser
  concluída ou desfeita automaticamente na próxima inicialização, sem deixar banco e arquivos
  de momentos diferentes.
- **FR-045**: Apenas um backup ou restauração MUST ocorrer por vez.
- **FR-046**: O painel MUST alertar o administrador quando o último backup automático falhou
  ou quando não há backup bem-sucedido há mais de 2 dias.

**Transporte e proteção geral**

- **FR-050**: O sistema MUST servir HTTPS com certificado fornecido pelo administrador, ou
  operar atrás de proxy confiável explicitamente configurado; com HTTPS ativo, acessos HTTP
  MUST ser redirecionados.
- **FR-051**: O sistema MUST enviar cabeçalhos de proteção do navegador (política de conteúdo
  restritiva, proibição de enquadramento por outros sites, bloqueio de detecção de tipo,
  política de referência) em todas as respostas.
- **FR-052**: Mensagens de erro exibidas MUST ser amigáveis e em português, sem detalhes
  internos, acompanhadas de um código de referência; detalhes técnicos ficam apenas nos
  registros de execução (inclusive para administradores).

**Site público provisório**

- **FR-060**: A rota pública `#/` MUST exibir uma página provisória com o nome do site, sem
  exigir login.
- **FR-061**: O conteúdo público MUST NOT incluir a interface do painel.

**Independência**

- **FR-070**: O sistema MUST NOT reutilizar código, nomes, prefixos ou estruturas de dados do
  sistema legado.

### Key Entities

- **Configuração da instalação**: nome do site, porta, modo de transporte, caminho do
  certificado, diretório de dados, segredos. Fica fora do banco, em arquivo local protegido.
- **Usuário**: nome de exibição, nome de usuário (único, sem diferenciar maiúsculas), e-mail
  opcional, perfil, status (ativo/desativado), exigência de troca de senha, data do último
  acesso.
- **Perfil**: nome, descrição, indicador de perfil fixo, conjunto de permissões.
- **Recurso**: algo protegido por permissão (ex.: usuários), com as ações aplicáveis;
  declarado por um módulo.
- **Permissão**: recurso × ação × alcance (Nenhum/Próprios/Todos) × áreas ("todas as áreas"
  explícito, ou uma lista; lista vazia = nenhuma área), concedida a um perfil.
- **Área**: unidade organizacional usada para restringir permissões sobre conteúdo; nome
  único, status (ativa/desativada). Itens de conteúdo das fases futuras pertencem a uma área e
  têm um usuário criador (dono).
- **Sessão**: usuário, criação, último uso, expiração, endereço de origem e agente do navegador.
- **Registro de auditoria**: data/hora, usuário, origem, ação, recurso, item, resultado, resumo.
- **Backup**: data, tipo (automático/manual/segurança/enviado), tamanho, versão da aplicação,
  verificação de integridade, procedência (verificado desta instalação ou não), status (em
  andamento/concluído/falho).
- **Faixas de acesso ao painel**: lista de faixas de endereços permitidas, com descrição.
- **Parâmetros de segurança**: inatividade e duração máxima da sessão, tentativas, janela e
  duração do bloqueio, tamanho mínimo de senha.
- **Configuração de backup**: horário, retenção, ativo, material de cifragem derivado da
  senha de backup (nunca a senha em si).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Um responsável técnico instala e coloca o site no ar, em Windows ou Linux, em
  menos de 10 minutos, executando um único comando, sem instalar nenhum outro software além
  do runtime.
- **SC-002**: Após reiniciar o servidor, o site volta a responder em até 1 minuto sem
  intervenção.
- **SC-003**: 100% das operações do painel testadas sem sessão ou sem permissão são recusadas
  (verificado por testes automatizados cobrindo todas as operações).
- **SC-004**: Um administrador cria um perfil, define permissões e cadastra um usuário em menos
  de 3 minutos na primeira tentativa.
- **SC-005**: Um ataque de força bruta de 1.000 tentativas contra uma conta resulta em no
  máximo 5 tentativas avaliadas a cada 15 minutos.
- **SC-006**: Backup e restauração de uma base com 1 GB de arquivos enviados concluem em menos
  de 5 minutos cada, e a restauração reproduz 100% dos usuários, perfis e arquivos do momento do
  backup.
- **SC-007**: O site público permanece respondendo durante a geração de um backup.
- **SC-008**: 100% das ações administrativas executadas em teste aparecem na auditoria com
  usuário, ação e resultado corretos.
- **SC-009**: As telas desta fase atingem conformidade WCAG 2.2 AA em verificação automatizada
  e navegação completa por teclado.

## Assumptions

- O público é uma organização com rede interna; a aplicação atende algumas centenas de
  visitantes simultâneos e algumas dezenas de usuários do painel.
- O servidor tem relógio correto e fuso horário configurado; horários do backup seguem o fuso
  do servidor.
- O certificado HTTPS é obtido pela organização (autoridade interna ou pública); emissão
  automática de certificados está fora do escopo.
- Envio de e-mail (recuperação de senha, alertas) está fora desta fase; alertas aparecem no
  painel.
- Login integrado ao diretório da organização (LDAP/AD) e autenticação em dois fatores estão
  fora desta fase e poderão ser módulos futuros.
- Sem a senha de backup não há como recuperar o conteúdo de um backup; guardá-la em local
  seguro é responsabilidade da organização.
- Cópia dos backups para outro servidor ou disco é responsabilidade da organização; a
  aplicação gera e mantém os arquivos no diretório de dados.
- A implantação em container é opcional e equivalente; o caminho principal é o pacote
  universal com serviço do sistema operacional.
- Os recursos de conteúdo (páginas, notícias, pessoas, mídia) e o construtor visual são das
  fases 002 a 005 e se registrarão na matriz de permissões criada aqui.
