# Feature Specification: Construtor Visual e Site Público

**Feature Branch**: `002-site-builder`

**Created**: 2026-12-04

**Status**: Draft

**Input**: User description: "Construtor visual + site público (feature 002 do Nexhub): trocar o site público provisório por um site montado pelo painel com construtor visual de arrastar e soltar (Puck): várias páginas (`#/p/<slug>`) e página inicial (`#/`), menu de navegação editável, cabeçalho e rodapé globais, blocos v1 (seções/colunas, texto, imagem, botão, barra de links, logo, rodapé/contatos, diretório de departamentos e sistemas com busca), rascunho/pré-visualização/publicação/histórico, permissões por recurso com alcance e área, auditoria, backup, WCAG 2.2 AA com reorganização por teclado, pt-BR, segurança de conteúdo (sem HTML livre, links seguros, imagens servidas pelo Nexhub), PWA instalável com mensagem clara sem rede. Fora do escopo: notícias (003), aniversariantes/datas (004), mídia/tutoriais (005), carrossel de gestores, idiomas."

> **Nota**: o Input acima é o pedido original, mantido literal. O Puck citado nele foi
> substituído por um editor próprio (Clarifications, "Session 2026-12-04 (aprovações do plano)",
> e emenda 1.1.0 da constituição).

## Clarifications

### Session 2026-12-04

- Q: Como as imagens chegam ao sistema antes da biblioteca de mídia (fase 005)? → A: Envio direto pelo bloco de imagem (PNG/JPEG/WebP, até 5 MiB por padrão, configurável), guardado pelo módulo do site e migrado para a biblioteca na 005.
- Q: Páginas podem ser restritas por área? → A: Sim; cada página pertence opcionalmente a uma área e a restrição por área da fase 001 se aplica.
- Q: Como é o diretório? → A: Cadastro completo de departamentos e sistemas (campos em FR-027); departamento e área de permissão são cadastros separados, com vínculo opcional.
- Q: Como uma página de quem não pode publicar chega a quem publica? → A: "Enviar para revisão": a página entra na lista "Aguardando publicação" do painel; quem publica publica ou devolve com comentário curto; sem e-mail.
- Q: Toda página publicada é aberta sem login? → A: Não; cada página pode ser marcada "somente com login" (qualquer conta ativa); quem não entrou vê um aviso para entrar.
- Q: Quais dados do diretório ficam visíveis no site? → A: Visibilidade definida por campo pelo perfil Administrador (público, só com login ou oculto), igual para todos os itens; padrão: tudo público, exceto o responsável (oculto).
- Q: Como o diretório recebe a carga inicial? → A: Importação e exportação CSV (";", UTF-8, compatível com Excel) de departamentos e sistemas, com pré-visualização e relatório de linhas recusadas antes de gravar.
- Q: O texto deve permitir tabelas? → A: Sim, por um bloco "Tabela" próprio (título, linha de cabeçalho, até 8 colunas e 100 linhas, só texto e links nas células); o bloco de texto continua sem tabelas.

### Session 2026-12-04 (aprovações do plano)

- Q: O Editor pode excluir páginas e itens do diretório? → A: Sim (FR-034 emendada).
- Q: Quantos eventos de auditoria gera uma importação CSV? → A: Um só, com as contagens (FR-035 e SC-008 emendadas).
- Q: O rascunho tem salvamento automático? → A: Sim, no servidor, a cada 30 s de edição, com um evento de auditoria por sessão de edição (FR-017a).
- Q: Qual motor de construtor usar? → A: Editor próprio (decisão de 2026-12-04, substitui o Puck), sem nenhuma exceção à política de segurança do site, com teclado e português nativos.
- Q: Que cores o editor pode usar? → A: Cores do tema e qualquer cor livre, com verificação de contraste que bloqueia combinações ilegíveis.
- Q: Quanta liberdade de aparência? → A: Estilos por bloco, opções por tamanho de tela, seções salvas, modelos de página e tema global, todos nesta fase, em duas etapas de entrega.

### Session 2026-12-04 (análise)

- Q: O MVP (Setup, Foundational, US1 e US2) pode ser liberado? → A: É um incremento **interno**: pode entrar na `main` pelo merge automático, mas nenhuma tag de versão (`vX.Y.Z`) da 002 é criada antes de a US5 (histórico e restauração) e a US6 (teclado) estarem prontas. *(Substituída pela "Session 2026-12-04 (análise 2)": a US1 passa a trazer o mínimo da US5 e da US6, e a tag fica para o fim da fase.)*
- Q: Qual o limite de seções salvas pessoais? → A: 200 por pessoa **e** 500 pessoais no total da instalação; acima de qualquer um dos dois, `409 limit_reached`. Mudar o compartilhamento de uma seção conta como criar no grupo de destino (pessoal ou compartilhada).
- Q: Contas com o perfil Administrador entram pelo site público? → A: Não (P10 aprovada): a recusa é indistinguível de senha errada e é auditada; o login do site também fica desligado enquanto nenhum módulo declara demanda (FR-037b).
- Q: Onde fica o bloco público Diretório (Constituição III)? → A: Na pasta neutra do site (`apps/web/src/site/blocks/`, registro fechado e divisão de bundle), com o validador no módulo `directory`; a justificativa fica no plano (Constitution Check III e Complexity Tracking).
- Q: Que cabeçalhos de segurança têm `/site-css/*` e `/media/site/*`? → A: Os próprios, mais `frame-ancestors 'none'` na CSP e `Referrer-Policy: same-origin` nas duas rotas (Constituição I).
- Q: Como o painel conhece o limite de imagem configurado? → A: `GET /site/images` devolve `maxBytes` (o valor efetivo de `NEXHUB_IMAGE_MAX_BYTES`); o painel usa esse valor na recusa antes do envio e na mensagem.
- Q: Como verificar a SC-005? → A: No e2e, com cache limpo e rede emulada de 10 Mbit/s e 20 ms de RTT; "por completo" = evento `load` com as imagens do conteúdo (`/media/site/*`) fora da medida, seguido de 500 ms sem requisição pendente (páginas de referência definidas na análise 3).
- Q: Os limites da FR-012 são exemplos? → A: Não: 200 nós (`Column` não conta), 4 níveis, 1 MiB e 48 filhos por `Grid`, como em contracts/blocks.md.

### Session 2026-12-04 (análise 2)

- Q: Como o que entra na `main` cumpre os Princípios IV (histórico com restauração) e VII (alternativa de teclado ao arrasto) antes da US5 e da US6? → A: A US1 traz o mínimo das duas: (a) comandos de teclado na Estrutura e um menu "Ações" mínimo por clique (alternativa por ponteiro simples, WCAG 2.5.7; análise 3) para mover um nó antes ou depois de um irmão e para dentro ou fora de um contêiner; (b) a lista de versões publicadas de uma página e a restauração de uma delas como rascunho. O resto da US6 (o restante do menu "Ações", "Mover para…", arrasto por teclado no canvas, anúncios completos) e da US5 (pré-visualizar uma versão, histórico de menu, cabeçalho e rodapé) continua nas próprias histórias. Assim, tudo o que entra na `main` cumpre a constituição; a tag de versão (`vX.Y.Z`) da 002 só é criada no fim da fase (depois do Polish).
- Q: A cópia local das alterações não salvas sobrevive ao fechamento da aba? → A: Sim. Ela fica no `localStorage` do painel (research R25), com a chave da pessoa e do documento (`nexhub.draft.<userId>.<kind>.<id|key>`) e o `version` de base guardado no valor; é apagada quando o salvamento correspondente é confirmado, ao sair da conta, ao entrar com outra conta, quando a pessoa descarta a recuperação e depois de 7 dias (privacidade em máquina compartilhada); ao reabrir o documento, o editor oferece a recuperação (FR-017a).
- Q: Uma seção pode "nunca empilhar" as colunas com 3 ou 4 colunas? → A: Não. `stackOn: "never"` só vale para layouts de até 2 colunas; com mais, a gravação é recusada com `content_invalid`. Assim, nenhum conteúdo válido exige rolagem horizontal da página na tela estreita (US2-3, FR-010b).
- Q: Qual o `reason` de uma `Grid` com mais de 48 filhos? → A: `content_limits`, como os outros limites da FR-012.

### Session 2026-12-04 (análise 3)

- Q: Que páginas a SC-005 cobre e as imagens contam nos 2 s? → A: As páginas de referência: a página inicial da semente (`#/`) e a página de referência "todos os blocos" usada nos testes. Os 2 s são medidos sem as imagens do conteúdo: evento `load` com as imagens do conteúdo (`/media/site/*`) fora da medida (bloqueadas no e2e), seguido de 500 ms sem requisição pendente. O orçamento de 500 KiB não muda.
- Q: Quando a cópia local das alterações não salvas é apagada? → A: Quando o salvamento é confirmado, ao sair da conta, ao entrar com outra conta, quando a pessoa descarta a recuperação e depois de 7 dias (FR-017a, normativo).
- Q: Que cenários validam o MVP (US1 + US2)? → A: Só os que não dependem da US4 nem da US7; cenários mistos são divididos e as partes da US4 e da US7 ficam marcadas (tasks.md, "MVP First"; quickstart 8, 14 e 49).
- Q: Se a etapa 2 sair da 002 (regra da T152), o que acontece com as tabelas e a semente? → A: As tabelas `site_sections` e `site_templates` e a semente do modelo "Página de serviço" ficam na 002 (já estão na Foundational); só as telas e as rotas da etapa 2 mudam de spec.
- Q: O plano cumpre a constituição "sem exceção"? → A: Não: cumpre com uma exceção justificada na Complexity Tracking (bloco Diretório na pasta neutra); o Princípio III fica "✅ com exceção justificada" e o I fica ✅ sem exceção, porque a isenção do token CSRF no login caiu (pergunta seguinte).
- Q: Os logins (do painel, da 001, e do site) continuam isentos do token CSRF? → A: Não (decisão do responsável, 2026-12-04): os dois exigem um token CSRF **pré-sessão**, além do `Origin`. Um `GET` (`/auth/csrf` no painel, `/public/auth/csrf` no site) grava um nonce com a hora de emissão no cookie `__Host-nexhub_precsrf` e devolve o HMAC-SHA256 dos dois com o segredo da instalação; o login manda esse valor em `X-CSRF-Token`, e a falta, a divergência ou um par com mais de 2 h (prazo conferido no servidor) dá `403 csrf` auditado (`auth.csrf`). Toda recusa de token CSRF, da sessão ou pré-sessão, responde com `reason: "csrf"`. No sucesso o cookie é apagado e o token da sessão assume; `logout` e a troca de senha continuam com o token da sessão (research R15a).
- Q: Como a pré-visualização escolhe o visitante (FR-018)? → A: A pessoa escolhe "visitante sem login" (padrão) ou "visitante com login".
- Q: Quando o visitante vê um menu, cabeçalho ou rodapé recém-publicado (SC-002, FR-037)? → A: O casco busca `/public/chrome` ao carregar e a cada navegação dentro do site, então a mudança aparece na navegação seguinte, sem recarregar a aba.
- Q: O que a restauração da versão n copia para o rascunho? → A: Documento, título e "somente com login" (data-model.md `site_page_versions.doc`/`title`/`login_only` → `site_pages.draft_doc`/`draft_title`/`draft_login_only`). Na página inicial, uma versão "somente com login" é recusada com `409 home_login_only`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Montar e publicar uma página (Priority: P1)

Uma pessoa da equipe de comunicação, com permissão para editar o site, entra no painel, cria
uma página "Serviços", dá a ela um título e um endereço (`#/p/servicos`) e a monta arrastando
blocos de uma lista fechada: uma seção com duas colunas, um texto de apresentação, uma imagem e
um botão para um sistema interno. Enquanto monta, vê a página como o visitante a verá. Salva
como rascunho, volta mais tarde, ajusta o texto e publica. A página aparece no site público no
endereço escolhido; o rascunho seguinte não afeta o que o público vê até ser publicado.

**Why this priority**: é o núcleo da fase: sem montar e publicar páginas, nada mais do site
existe. Sozinha, já substitui a página provisória por conteúdo real.

**Independent Test**: com um perfil que tem permissão de criar, editar e publicar páginas, criar
uma página com os blocos de layout, salvar como rascunho, conferir que o público ainda não a vê,
publicar e conferir que o público a vê no endereço escolhido. Também, só com o teclado, mover
um bloco pela Estrutura (antes, depois, para dentro e para fora de uma coluna) e restaurar uma
versão publicada anterior como rascunho (o mínimo da US6 e da US5 trazido para a US1;
Clarifications, "análise 2").

**Acceptance Scenarios**:

1. **Given** uma pessoa com permissão de criar páginas, **When** ela cria a página "Serviços"
   com o endereço `servicos`, adiciona blocos e salva, **Then** a página fica em rascunho, não
   aparece para visitantes e aparece na lista de páginas do painel como "Rascunho".
2. **Given** uma página em rascunho, **When** alguém com permissão de publicar a publica,
   **Then** visitantes passam a ver exatamente o conteúdo pré-visualizado em `#/p/servicos`.
3. **Given** uma página publicada, **When** um editor muda o texto e salva sem publicar,
   **Then** visitantes continuam vendo a versão publicada e o painel indica que há alterações
   não publicadas.
4. **Given** uma pessoa que pode editar mas não publicar, **When** ela envia a página para
   revisão, **Then** a página aparece em "Aguardando publicação" para quem pode publicá-la, que
   a publica ou a devolve com um comentário que a autora vê no painel.
5. **Given** um endereço já usado por outra página, ou uma palavra reservada (ex.: `admin`),
   **When** alguém tenta usá-lo, **Then** o painel recusa e explica o motivo.
6. **Given** qualquer bloco ou campo que não faça parte da lista fechada ou com dados
   inválidos (ex.: link `javascript:`), **When** uma página é salva, **Then** o sistema recusa
   a gravação e aponta o problema.
7. **Given** uma página publicada, **When** alguém sem permissão tenta editá-la ou publicá-la,
   **Then** a ação é recusada e registrada na auditoria.
8. **Given** o editor de páginas, **When** a pessoa usa só o teclado no painel Estrutura,
   **Then** consegue mover um bloco antes ou depois de um irmão e para dentro ou fora de um
   contêiner, com o foco no bloco movido e o resultado anunciado (mínimo da US6-1).
9. **Given** uma página publicada mais de uma vez, **When** alguém com permissão de editar abre a
   lista de versões e restaura uma anterior, **Then** o conteúdo dela vira o rascunho, o público
   não muda até nova publicação e a ação é auditada (mínimo da US5-1 e da US5-2).

---

### User Story 2 - Navegar pelo site público (Priority: P1)

Um servidor abre o Nexhub no navegador. Vê o cabeçalho com o logo e o nome do site, o menu
de navegação e a página inicial montada pela equipe. Pelo menu, chega a outras páginas; no
celular, o menu fica atrás de um botão. Links externos abrem em nova aba, avisando quem usa
leitor de tela. O rodapé mostra endereço, telefones e links úteis. Se a rede cair, o site
instalado mostra uma mensagem clara em vez de uma tela quebrada.

**Why this priority**: é a razão de existir do site: o público precisa encontrar a
informação. Junto com a US1 forma o produto mínimo da fase.

**Independent Test**: com páginas, menu, cabeçalho e rodapé já publicados, um visitante sem
login abre `#/`, navega pelo menu até outra página, usa o site em tela estreita e só com
teclado, e abre o app instalado sem rede.

**Acceptance Scenarios**:

1. **Given** um site com página inicial publicada, **When** um visitante abre `#/`, **Then**
   vê cabeçalho, menu, conteúdo da página inicial e rodapé, sem login e sem nenhum link para o
   painel.
2. **Given** um endereço de página inexistente ou não publicada, **When** um visitante o abre,
   **Then** vê uma página "não encontrada" com o menu e o rodapé, sem revelar se existe um
   rascunho com aquele endereço.
3. **Given** uma tela estreita (faixa celular da FR-010b, testada em 360 px), **When** o
   visitante abre o site, **Then** o menu fica recolhido atrás de um botão acessível, as colunas
   empilham conforme a opção da seção e nada exige rolagem horizontal da página.
4. **Given** o app instalado e a rede desligada, **When** o visitante o abre, **Then** vê o nome
   do site e uma mensagem clara de que está sem conexão.
5. **Given** uma página publicada marcada "somente com login", **When** um visitante sem login
   a abre, **Then** vê um aviso para entrar; **When** entra com uma conta ativa, **Then** vê a
   página, e o item de menu dela passa a aparecer.
6. **Given** um visitante que navega só pelo teclado ou com leitor de tela, **When** percorre o
   site, **Then** há link para pular ao conteúdo, foco visível, título de página que muda a cada
   navegação e todos os elementos têm nome acessível.

---

### User Story 3 - Editar menu, cabeçalho e rodapé (Priority: P2)

A pessoa responsável pela navegação reorganiza o menu: cria um grupo "Serviços" com três
páginas internas e um link externo para o sistema de protocolo, muda a ordem dos itens e
atualiza os telefones do rodapé. Pré-visualiza o site com o menu novo antes de publicar e, ao
publicar, todas as páginas passam a mostrar o menu e o rodapé atualizados.

**Why this priority**: o menu e o rodapé são compartilhados por todas as páginas; com eles
editáveis, nenhuma informação institucional fica presa no código. Depende das páginas da US1.

**Independent Test**: com permissão de navegação e de layout, editar menu, cabeçalho e rodapé,
pré-visualizar, publicar e conferir em duas páginas diferentes do site que ambas mostram as
mudanças.

**Acceptance Scenarios**:

1. **Given** permissão de editar a navegação, **When** a pessoa adiciona itens (página interna,
   link externo, grupo com subitens até 2 níveis) e muda a ordem, **Then** o rascunho do menu é
   salvo e o site público continua com o menu publicado até a publicação.
2. **Given** um item de menu que aponta para uma página, **When** essa página é despublicada ou
   excluída, **Then** o item deixa de aparecer no site público e o painel avisa que ele aponta
   para uma página indisponível.
3. **Given** permissão de editar o layout global, **When** a pessoa altera logo, cabeçalho ou
   rodapé e publica, **Then** todas as páginas passam a usar a versão nova.
4. **Given** alguém sem permissão de navegação, **When** tenta alterar o menu, **Then** a ação é
   recusada e registrada na auditoria.

---

### User Story 4 - Diretório de departamentos e sistemas com busca (Priority: P2)

A equipe mantém no painel o cadastro de departamentos (nome, sigla, telefone, ramal, e-mail,
local) e de sistemas internos (nome, endereço, categoria, descrição). Em qualquer página, um
editor insere o bloco "Diretório", que mostra a lista organizada por categoria com uma caixa de
busca. Um visitante digita "protocolo" ou um número de ramal e encontra o departamento ou o
sistema enquanto digita (FR-028, SC-004).

**Why this priority**: é o conteúdo mais procurado de um portal interno e o único bloco v1 com dados
próprios e busca. Pode ser entregue depois das páginas sem bloqueá-las.

**Independent Test**: cadastrar departamentos e sistemas no painel, inserir o bloco Diretório em
uma página publicada e buscar por nome, sigla, ramal e nome de sistema como visitante.

**Acceptance Scenarios**:

1. **Given** permissão de editar o diretório, **When** a pessoa cadastra, altera, desativa ou
   exclui um departamento ou sistema, **Then** a mudança aparece no bloco Diretório de todas as
   páginas publicadas que o usam, e a ação é registrada na auditoria.
2. **Given** um bloco Diretório publicado, **When** o visitante digita parte de um nome, sigla,
   ramal ou nome de sistema, **Then** a lista mostra só os itens correspondentes, sem diferenciar
   maiúsculas, minúsculas ou acentos, e anuncia a quantidade de resultados para leitores de tela.
3. **Given** uma busca sem resultado, **When** o visitante a faz, **Then** vê uma mensagem clara
   de que nada foi encontrado.
4. **Given** um item desativado, **When** o visitante consulta o diretório, **Then** o item não
   aparece.
5. **Given** uma planilha CSV com 300 departamentos, 3 deles com e-mail inválido, **When** a
   pessoa a importa, **Then** vê a pré-visualização com 297 itens válidos e as 3 linhas recusadas
   com o motivo, e só depois de confirmar os itens são gravados.
6. **Given** um departamento com campos vazios (ex.: sem e-mail), **When** é exibido, **Then** os
   campos vazios simplesmente não aparecem.

---

### User Story 5 - Histórico e restauração de versões (Priority: P3)

Depois de uma publicação errada, a responsável abre o histórico da página, vê as versões
publicadas com data, autor e número, pré-visualiza uma versão anterior e a restaura. A versão
restaurada volta como rascunho, para ela revisar e publicar de novo.

**Why this priority**: reduz o risco de editar o site, mas o site funciona sem ela.

**Independent Test**: publicar três versões de uma página, abrir o histórico, pré-visualizar a
primeira, restaurá-la e publicar; conferir que o público vê o conteúdo da primeira versão.

**Acceptance Scenarios**:

1. **Given** uma página publicada várias vezes, **When** alguém com permissão de editar abre o
   histórico, **Then** vê as versões publicadas da mais nova para a mais antiga, cada uma com data, autor e
   número.
2. **Given** uma versão anterior, **When** a pessoa a restaura, **Then** o conteúdo dela vira o
   rascunho atual, o que o público vê não muda até nova publicação, e a ação é auditada.
3. **Given** o menu, o cabeçalho ou o rodapé, **When** a pessoa abre o histórico deles, **Then**
   pode pré-visualizar e restaurar versões publicadas da mesma forma.

---

### User Story 6 - Editar sem mouse (Priority: P3)

Uma editora que usa só teclado (ou leitor de tela) monta uma página: insere um bloco, move-o
para cima e para baixo, edita os campos e publica, sem precisar arrastar nada.

**Why this priority**: obrigação de acessibilidade do painel (constituição, princípio VII);
pequena em escopo, mas pode bloquear a entrega se esquecida.

**Independent Test**: montar e publicar uma página completa usando apenas o teclado, com leitor
de tela ligado, e passar na verificação automática de acessibilidade das telas do editor.

**Acceptance Scenarios**:

1. **Given** o editor de páginas, **When** a pessoa usa só o teclado, **Then** consegue inserir
   um bloco, movê-lo antes ou depois de outro, entrar e sair de colunas, editar campos, excluir
   e desfazer, com o foco sempre visível e as mudanças anunciadas.
2. **Given** a preferência do sistema por menos animação, **When** o editor ou o site é usado,
   **Then** as transições e animações são suprimidas, como define a FR-045.

---

### User Story 7 - Personalizar a aparência e reutilizar seções (Priority: P3)

A responsável pelo site ajusta o tema (cores da marca e cantos) e publica; todas as páginas
mudam juntas. Uma editora monta uma seção "Destaques" com fundo colorido, salva-a como seção
salva e a insere em outra página; depois cria uma página nova a partir do modelo
"Página de serviço".

**Why this priority**: dá liberdade visual sem código, mas o site funciona com a aparência
padrão.

**Independent Test**: publicar um tema novo e conferir duas páginas; salvar e reutilizar uma
seção; criar página por modelo; tentar uma cor de texto ilegível sobre o fundo e ver o bloqueio.

**Acceptance Scenarios**:

1. **Given** permissão de layout, **When** a pessoa muda as cores do tema e publica, **Then**
   todas as páginas passam a usar as cores novas.
2. **Given** uma combinação de texto e fundo com contraste insuficiente, **When** a pessoa tenta
   salvar, **Then** o painel bloqueia e mostra o contraste atual e o mínimo exigido.
3. **Given** uma seção salva, **When** é inserida em outra página e alterada ali, **Then** a
   seção original e as outras páginas não mudam.
4. **Given** um bloco marcado para ocultar no celular, **When** o site é aberto numa tela
   estreita, **Then** o bloco não aparece.

---

### Edge Cases

- Duas pessoas editam o mesmo rascunho ao mesmo tempo: a segunda gravação baseada em versão
  desatualizada é recusada com aviso para recarregar (mesmo padrão da fase 001).
- Excluir ou despublicar a página marcada como inicial: recusado até outra página ser marcada
  como inicial (FR-004).
- Site recém-instalado, sem nenhuma página publicada: vale a página inicial padrão da FR-005.
- Excluir uma página que é alvo de itens do menu ou de botões em outras páginas: o painel avisa
  quantas referências existem antes de confirmar; após a exclusão, os itens de menu somem do
  site e os botões que apontavam para ela deixam de ser exibidos.
- Página com muitos blocos ou aninhamento excessivo: o sistema recusa conteúdo acima dos
  limites da FR-012 com mensagem clara (qual limite foi ultrapassado e o valor encontrado).
- Endereço com maiúsculas, acentos ou espaços: o painel sugere a forma válida (ex.: "Serviços
  Gerais" → `servicos-gerais`).
- Imagem enviada com tipo não permitido, tamanho acima do limite ou conteúdo que não bate com a
  extensão: recusada com mensagem clara.
- Restauração de backup durante a edição: o editor recebe a mensagem de manutenção da fase 001 e
  o rascunho não salvo é preservado na cópia local da FR-017a, com a oferta de recuperação ao
  voltar.
- Um bloco cujo formato mudou numa versão futura do sistema: o conteúdo antigo continua sendo
  exibido e é convertido para o formato novo ao ser aberto no editor, sem perda (critério
  verificável na FR-013).
- A sessão de quem lê uma página "somente com login" expira: o conteúdo some e aparece o aviso
  para entrar nos gatilhos da FR-037c (próxima requisição, navegação ou volta à aba).
- Uma conta desativada enquanto está lendo páginas restritas perde o acesso na próxima
  requisição (sessões invalidadas, como na fase 001; FR-037c).
- Visitante abre uma página com o app instalado e conexão lenta: o cabeçalho e o rodapé são
  exibidos antes do conteúdo da página, e o lugar do conteúdo mostra o indicador "Carregando…"
  até ele chegar (FR-037).

"Mensagem clara", nesta spec, é uma mensagem em pt-BR (FR-044) que diz o motivo e a ação
esperada da pessoa; nos limites, diz também qual limite foi ultrapassado e o valor encontrado
(contracts/blocks.md, "Limites").

## Requirements *(mandatory)*

### Functional Requirements

#### Páginas

- **FR-001**: O sistema MUST permitir criar, editar, excluir e listar páginas, cada uma com
  título, endereço (slug) e conteúdo montado a partir de blocos.
- **FR-002**: O endereço de uma página MUST usar apenas letras minúsculas sem acento, números e
  hífen (2 a 60 caracteres), ser único e não pode ser uma palavra reservada (lista canônica em
  data-model.md, "Palavras reservadas"; ex.: `admin`, `p`, `api`, `inicio`). O painel MUST
  sugerir a forma válida a partir do título.
- **FR-003**: O endereço MUST poder mudar enquanto a página nunca foi publicada; depois da
  primeira publicação, MUST ficar fixo (links antigos não quebram).
- **FR-004**: Exatamente uma página MUST estar marcada como página inicial, exibida em `#/`. O
  sistema MUST impedir excluir ou despublicar a página inicial.
- **FR-005**: Na primeira inicialização desta fase, o sistema MUST criar uma página inicial
  padrão publicada, com o nome do site e uma frase neutra, substituindo a página provisória da
  fase 001.

#### Construtor e blocos

- **FR-006**: O painel MUST oferecer um construtor visual de arrastar e soltar em que a página é
  montada com blocos de uma lista fechada, mostrando o resultado como o visitante o verá.
- **FR-007**: A lista de blocos desta fase MUST ser: seção (com 1 a 4 colunas e a proporção
  (layout) "conteúdo + barra lateral"; as colunas são estruturas internas da seção), grade, texto, imagem, botão, tabela, barra de links, logo/nome do
  site, rodapé/contatos e diretório (US4). Cada bloco MUST ter campos com validação própria.
- **FR-008**: O texto MUST aceitar apenas formatação estruturada e limitada (parágrafos,
  títulos de nível 2 a 4, listas, negrito, itálico e links); MUST NOT existir bloco nem campo
  que aceite HTML, script ou estilo livre.
- **FR-008a**: O bloco Tabela MUST ter título (legenda), uma linha de cabeçalho e até 8 colunas
  e 100 linhas; células MUST aceitar só texto simples e links (FR-009). A tabela MUST ser
  acessível (cabeçalhos associados às células) e MUST rolar horizontalmente dentro do próprio
  bloco em telas estreitas, sem rolar a página inteira. O bloco de texto MUST NOT ter tabelas.
- **FR-009**: Links (em texto, botão, barra de links, menu e rodapé) MUST aceitar apenas
  endereços `http`, `https`, `mailto`, `tel` ou páginas internas do site; qualquer outro
  esquema MUST ser recusado. Links externos MUST abrir em nova aba e informar isso a leitores
  de tela.
- **FR-010**: Cada bloco MUST permitir ajustar a aparência por controles do painel: fundo (cor ou
  imagem enviada ao sistema), cor do texto, espaçamento interno e externo, borda, cantos
  arredondados, sombra, tamanho de texto da escala do tema e alinhamento. Espaçamentos, cantos,
  sombras e tamanhos de texto MUST vir de escalas fixas do tema. Cores MUST poder ser do tema ou
  livres (código de cor), e o sistema MUST bloquear a gravação de combinações de texto e fundo
  com contraste abaixo de 4,5:1 (3:1 para texto grande). "Texto grande" é o texto cujo tamanho
  efetivo na escala do tema é `xl` (24 px) ou maior; negrito não reduz o mínimo (research R24).
  Ao bloquear, o painel MUST mostrar a razão atual e o mínimo exigido no formato pt-BR (FR-044),
  indicando o nó afetado. Campos de estilo seguem a FR-008.
- **FR-010a**: Seções MUST aceitar de 1 a 4 colunas, só nas proporções da lista fechada de
  contracts/blocks.md ("Section", prop `layout`), grade e aninhamento (até o limite da FR-012).
- **FR-010b**: Cada bloco MUST poder ser ocultado no celular, no tablet ou no computador (nunca
  nos três ao mesmo tempo), e seções MUST permitir escolher abaixo de qual largura as colunas
  empilham (celular, tablet ou nunca) e em que ordem. "Nunca empilhar" MUST valer só para
  layouts de até 2 colunas; com mais colunas, a gravação MUST ser recusada (`content_invalid`).
  As faixas de largura são as de contracts/blocks.md, "Estilo": celular abaixo de 640 px,
  tablet de 640 a 1023 px e computador a partir de 1024 px. "Tela estreita", nesta spec, é a
  faixa celular, testada a partir de 360 px; nenhum conteúdo válido MUST exigir rolagem
  horizontal da página a partir de 360 px (a tabela rola dentro do próprio bloco, FR-008a). O
  editor MUST oferecer pré-visualização nas larguras de celular, tablet e computador.
- **FR-010c**: Quem pode editar páginas MUST poder salvar uma seção montada para reutilizá-la em
  outras páginas (cópia independente) e criar páginas a partir de modelos. Uma seção salva é
  **pessoal** (só a dona a vê e a altera) ou **compartilhada** (todos que editam páginas a veem
  e inserem); o Administrador e quem tem permissão de layout MUST poder gerenciar os modelos e
  as seções salvas compartilhadas. Limites, com recusa `limit_reached`: 200 seções pessoais por
  pessoa, 500 seções pessoais no total da instalação, 500 compartilhadas e 100 modelos; mudar o
  compartilhamento de uma seção conta como criá-la no grupo de destino. O nome de um modelo MUST
  ser único, sem diferenciar maiúsculas (`name_taken`). Detalhes em data-model.md,
  `site_sections` e `site_templates`.
- **FR-010d**: O site MUST ter um tema global, editável por quem tem permissão de layout, com
  cores da marca, fonte (entre as oferecidas pelo sistema), cantos e espaçamento base; o tema
  segue o mesmo fluxo de rascunho, pré-visualização, publicação e histórico do cabeçalho e
  rodapé.
- **FR-010e**: *(Nota de rastreio, sem obrigação própria.)* A aplicação da aparência escolhida
  no site público, com o descarte de valores de aparência inválidos, é exigida pela FR-047; o
  identificador fica para os testes e cenários que já o citam.
- **FR-011**: O servidor MUST validar todo conteúdo salvo contra a lista de blocos registrados e
  seus campos, e MUST recusar blocos desconhecidos, campos extras e valores inválidos, mesmo que
  o navegador não tenha recusado.
- **FR-012**: O sistema MUST limitar o tamanho de um documento a: até 200 nós (contêineres e
  blocos; `Column` não conta), até 4 níveis de aninhamento, até 1 MiB (1.048.576 bytes) de
  conteúdo e até 48 filhos por `Grid`; e MUST recusar o que ultrapassar, com mensagem clara e o
  motivo `content_limits` em todos esses casos. A fonte normativa dos limites é
  contracts/blocks.md, "Limites".
- **FR-013**: Cada bloco MUST ter uma versão de formato; conteúdo gravado com formato antigo MUST
  continuar sendo exibido e MUST ser convertido ao formato atual quando aberto no editor. A
  conversão MUST ser sem perda: o documento convertido, exibido no site, MUST ser idêntico ao
  original exibido (verificado com um documento de exemplo de cada versão de formato).
- **FR-014**: Blocos de fases futuras (notícias, aniversariantes, datas, mídia) MUST poder ser
  acrescentados à lista fechada só com o registro do nó no `nodeRegistry`, em `siteBlocks` e em
  `editorBlocks`, sem alterar o construtor, o renderizador, o gerador de folhas nem a validação
  recursiva.

#### Imagens

- **FR-015**: O bloco de imagem MUST exibir somente imagens armazenadas e servidas pelo próprio
  sistema, com texto alternativo obrigatório (ou marcação explícita de imagem decorativa).
  As imagens são enviadas diretamente pelo bloco de imagem e guardadas pelo módulo do
  site. Os documentos MUST referenciar cada imagem por um id estável (registrado em
  `site_refs`), nunca pelo caminho do arquivo, para que a migração futura para a biblioteca de
  mídia (Assumptions, fase 005) não quebre as páginas.
- **FR-016**: Imagens enviadas MUST ser aceitas apenas nos tipos PNG, JPEG e WebP, verificados
  pelo conteúdo e não só pela extensão, com tamanho máximo configurado (padrão 5 MiB, faixa de
  1 a 20 MiB), lado de no máximo 8.192 px e no máximo 40 MP; SVG, imagens animadas (APNG e WebP
  animado) e qualquer outro tipo MUST ser recusados. O painel MUST conhecer o limite efetivo
  configurado e usá-lo na recusa antes do envio e na mensagem.

#### Rascunho, pré-visualização e publicação

- **FR-017**: Páginas, menu, cabeçalho, rodapé e tema MUST ter rascunho separado da versão
  publicada; salvar MUST alterar só o rascunho.
- **FR-017a**: O rascunho MUST ser salvo automaticamente no servidor a cada 30 segundos de
  edição com alterações, sem publicar nada; a pessoa vê quando foi o último salvamento.
  Salvamentos automáticos seguem o controle de versão (FR-022). Ao sair do editor, o rascunho
  MUST ser enviado ao servidor quando possível (troca de tela no painel sempre; ao fechar a aba,
  só quando o envio cabe no limite garantido pelo navegador, 60 KiB); em todos os casos, o
  editor MUST guardar uma cópia local das alterações não salvas num armazenamento do navegador
  que sobrevive ao fechamento da aba (research R25), apagá-la quando o salvamento é confirmado,
  ao sair da conta, ao entrar com outra conta, quando a pessoa descarta a recuperação e depois de
  7 dias, e oferecer recuperá-la ao reabrir o documento (inclusive depois de fechar a
  aba e depois de uma manutenção). Uma **sessão de edição** agrupa os
  salvamentos automáticos de uma pessoa num documento: começa no primeiro salvamento automático
  e termina com 30 min sem salvamento, com 8 h de duração, com um Salvar manual, com publicação,
  envio, devolução, restauração ou exclusão, ou com um salvamento automático que muda área,
  endereço ou "somente com login" (que abre outra sessão); detalhes em data-model.md,
  `site_edit_sessions` (P19).
- **FR-018**: O painel MUST permitir pré-visualizar o rascunho exatamente como o visitante o
  verá, incluindo menu, cabeçalho e rodapé (rascunhos ou publicados, à escolha), sem que a
  pré-visualização fique acessível ao público. A pessoa MUST escolher ver como "visitante sem
  login" (padrão) ou "visitante com login" (campos do diretório, itens de menu e links que
  dependem do login).
- **FR-019**: Publicar MUST exigir a permissão de publicar do recurso e MUST tornar o rascunho a
  versão publicada de forma atômica (o visitante nunca vê metade de uma alteração).
- **FR-020**: Despublicar uma página MUST tirá-la do site público sem apagar o conteúdo.
- **FR-020a**: Quem edita uma página sem permissão de publicar MUST poder enviá-la para
  revisão. Páginas em revisão MUST aparecer numa lista "Aguardando publicação" do painel para
  quem tem permissão de publicá-las (respeitando alcance e área), que MUST poder publicar ou
  devolver com um comentário curto (até 500 caracteres), visível para quem enviou. Uma nova
  edição do rascunho tira a página da revisão. Não há envio de e-mail nesta fase.
- **FR-020b**: A lista de páginas do painel MUST exibir a situação de cada página (rascunho,
  publicada, com alterações não publicadas ou despublicada) e, à parte, o estado de revisão
  (nenhum, em revisão ou devolvida, com o comentário), conforme data-model.md, "Situação da
  página".
- **FR-021**: O sistema MUST guardar as últimas 50 versões publicadas de cada página e de menu,
  cabeçalho, rodapé e tema, com data, autor e número de versão, listadas da mais nova para a mais
  antiga, e MUST permitir pré-visualizar e
  restaurar qualquer uma delas como rascunho.
- **FR-022**: A gravação MUST usar controle de versão: uma gravação baseada em versão
  desatualizada MUST ser recusada com aviso para recarregar.

#### Menu, cabeçalho e rodapé

- **FR-023**: O menu de navegação MUST aceitar itens que apontam para páginas internas, links
  externos e grupos com subitens, em até 2 níveis e até 50 itens, com ordem definida pelo editor.
- **FR-024**: Itens de menu que apontam para páginas despublicadas ou excluídas MUST ser
  omitidos do site público e sinalizados no painel.
- **FR-024a**: Antes de excluir ou despublicar uma página, o painel MUST mostrar quantas
  referências a ela existem (menu, cabeçalho, rodapé e outras páginas, em rascunhos e versões
  publicadas). No site público, botões e links para páginas indisponíveis MUST NOT ser exibidos.
- **FR-025**: Cabeçalho e rodapé MUST ser únicos para todo o site e montados com os blocos
  permitidos para eles (logo/nome do site, barra de links, texto, rodapé/contatos).
- **FR-026**: O cabeçalho MUST usar o nome do site já configurável na fase 001; alterar o nome
  do site MUST refletir em todas as páginas.

#### Diretório

- **FR-027**: O painel MUST permitir cadastrar, editar, ativar/desativar, ordenar e excluir
  departamentos e sistemas do diretório, com categorias para agrupá-los.
  Departamento MUST ter: nome, sigla, departamento superior (opcional), telefone,
  ramal, e-mail, local, horário de atendimento, responsável (texto livre), categoria, ordem e
  situação (ativo/inativo). Sistema MUST ter: nome, endereço, categoria, descrição,
  departamento responsável (opcional), indicação interno/externo, ordem e situação.
  Departamento do diretório e área de permissão (fase 001) são cadastros separados; um
  departamento MAY ser vinculado opcionalmente a uma área.
- **FR-027a**: O painel MUST permitir exportar e importar departamentos e sistemas em CSV
  (separador ";", UTF-8 com BOM na exportação e na planilha de exemplo, para o Excel reconhecer a
  codificação; contracts/csv-diretorio.md, "Formato"), com uma planilha de exemplo para download
  (o termo "modelo" fica reservado ao modelo de página, FR-010c). A importação
  MUST mostrar uma pré-visualização com o que será criado e atualizado e a lista de linhas
  recusadas com o motivo, e só gravar após confirmação: as linhas válidas são gravadas de uma
  vez (se a gravação falhar, nada muda) e as recusadas são ignoradas. Linhas são casadas com
  itens existentes pela sigla (departamentos) ou pelo nome (sistemas). Limite: até 2 MiB e até
  2.000 linhas de dados por arquivo; o arquivo MUST ser texto (bytes iniciais conferidos,
  contracts/csv-diretorio.md, "Formato"). A exportação MUST proteger contra fórmulas (mesmo cuidado do CSV da auditoria da
  fase 001). A auditoria de importar e exportar segue a FR-035.
- **FR-028**: O bloco Diretório MUST permitir escolher o que exibir (departamentos, sistemas ou
  ambos; todas as categorias ou algumas) e MUST oferecer busca por nome, sigla, ramal, telefone
  e nome de sistema, sem diferenciar maiúsculas, minúsculas e acentos, com a lista atualizada a
  cada tecla, no navegador, sem nova requisição ao servidor. Escopo da medida de tempo: a função
  de busca (normalização e filtragem sobre os itens já recebidos) MUST responder em menos de
  500 ms por tecla para 2.000 itens, medida em Node no CI; a renderização da lista e o anúncio
  para leitores de tela ficam fora dessa medida (SC-004). A quantidade de resultados MUST ser
  anunciada numa região de status, e uma busca sem resultado MUST mostrar uma mensagem clara
  (FR-044).
- **FR-029**: A busca desta fase MUST cobrir apenas o diretório; busca no conteúdo das páginas e
  em notícias fica para fases futuras.
- **FR-030**: O perfil Administrador MUST definir, para cada campo do diretório, se ele é exibido a
  todos, só a quem entrou com login, ou a ninguém no site (oculto), com a mesma regra para todos
  os itens. Padrão: todos os campos públicos, exceto o responsável (oculto). O site público MUST
  enviar ao navegador somente os campos permitidos para quem está vendo e apenas de itens
  ativos; a busca MUST considerar só esses campos. Campos vazios MUST NOT ser enviados nem
  exibidos.

#### Permissões e auditoria

- **FR-031**: O sistema MUST registrar na matriz de permissões da fase 001 recursos separados
  para páginas, navegação (menu), layout global (cabeçalho, rodapé, tema, modelos de página e
  seções salvas compartilhadas) e diretório, com as ações de cada recurso definidas em
  data-model.md, "Permissões" (fonte normativa), e um recurso só do Administrador para a visibilidade dos campos do
  diretório (FR-030).
- **FR-032**: Páginas MUST respeitar o alcance Próprios/Todos (quem criou a página é o dono).
  Cada página MAY pertencer a uma área; quando pertence, a restrição por área da
  fase 001 se aplica (um perfil restrito a áreas só vê no painel, edita, publica e exclui
  páginas dessas áreas). Restringir por área nunca amplia o alcance.
- **FR-033**: Navegação e layout global MUST ter apenas alcance Nenhum/Todos (não há dono nem
  área).
- **FR-034**: Os perfis padrão MUST receber estas permissões iniciais: Administrador com tudo;
  Editor com ver, criar, editar, publicar e excluir em páginas (Todos), ver, criar, editar e
  excluir no diretório, e ver, editar e publicar em navegação e layout;
  Autor com ver e criar páginas e editar as próprias, sem publicar, e sem nenhuma permissão em
  navegação, layout e diretório.
- **FR-035**: Toda criação, alteração, envio para revisão, devolução, publicação, despublicação, restauração de versão e
  exclusão de página, menu, cabeçalho, rodapé, tema, seção salva, modelo de página, item e
  categoria do diretório, visibilidade dos campos do diretório e imagem, e toda exportação do
  diretório, MUST gerar exatamente um evento de auditoria com identificador, endereço e número
  de versão (quando houver), sem o conteúdo inteiro. Exceções: os salvamentos automáticos de
  uma mesma sessão de edição (FR-017a), de página ou de global (inclusive o tema), geram um único
  evento de alteração; uma importação CSV do diretório (FR-027a) gera um único evento com as
  contagens de criados, atualizados e recusados.
- **FR-036**: Toda recusa de permissão nestas operações MUST ser registrada na auditoria (mesmo
  padrão da fase 001).

#### Site público

- **FR-037**: O site público MUST exibir apenas conteúdo publicado, sem login (exceto páginas
  "somente com login", FR-037a), em `#/` (página
  inicial) e `#/p/<endereço>`, com cabeçalho, menu e rodapé publicados, buscados de novo ao
  carregar e a cada navegação dentro do site (`/public/chrome`). Enquanto o conteúdo da
  página carrega, cabeçalho, menu e rodapé MUST já ser exibidos, e o lugar do conteúdo MUST
  mostrar o indicador "Carregando…".
- **FR-037a**: Cada página MUST poder ser marcada como "somente com login". Uma página
  assim MUST ser exibida apenas a quem entrou com uma conta ativa da fase 001 (não é preciso
  nenhuma permissão adicional); quem não entrou MUST ver um aviso para entrar, sem o conteúdo da
  página. A página inicial MUST NOT ser marcada como "somente com login".
- **FR-037b**: O site público MUST oferecer entrar e sair com as contas da fase 001 (mesmas
  regras de senha, bloqueio, sessão e troca obrigatória de senha), sem exigir as faixas de IP do
  painel e sem levar ao painel. Entrar pelo site MUST NOT conceder acesso a nada além das páginas
  "somente com login" (e dos campos do diretório visíveis só com login). Contas com o perfil
  Administrador MUST NOT entrar pelo site: a recusa MUST ser indistinguível de senha errada
  (mesma resposta e mesmo tempo) e MUST ser auditada (P10). Entrar e trocar a senha pelo site
  MUST ficar desligados enquanto nenhum módulo declara demanda (nenhuma página publicada
  "somente com login" e nenhum campo do diretório com visibilidade "só com login"); sair fica
  sempre disponível (P10). Entrar pelo site MUST exigir o token CSRF pré-sessão, como o login do
  painel (research R15a).
- **FR-037c**: Itens de menu que apontam para páginas "somente com login" MUST aparecer só para
  quem entrou. O conteúdo dessas páginas MUST NOT ser guardado no app instalado nem em cache
  compartilhado, e MUST deixar de ser exibido: ao sair explicitamente, em até 1 segundo em todas
  as abas abertas do site no mesmo navegador; quando a sessão expira ou a conta é desativada, na próxima requisição ao
  servidor, na próxima navegação ou quando a pessoa volta à aba, o que vier primeiro.
- **FR-038**: Endereço inexistente ou não publicado MUST mostrar a página "não encontrada" sem
  revelar se existe rascunho com aquele endereço.
- **FR-039**: O site público MUST NOT carregar o código do painel nem do construtor, e MUST NOT
  ter link para o painel.
- **FR-040**: O título da aba do navegador MUST mostrar o título da página e o nome do site, e
  mudar a cada navegação.
- **FR-041**: O site MUST continuar instalável; sem conexão, o app instalado MUST mostrar o nome
  do site e uma mensagem clara de que está sem conexão. Páginas montadas não precisam ficar
  disponíveis sem conexão nesta fase.
- **FR-042**: O site público MUST seguir as diretrizes de acessibilidade WCAG 2.2 nível AA,
  incluindo link para pular ao conteúdo, foco visível, menu acessível por teclado em tela larga
  e estreita (na faixa celular, o menu MUST ficar recolhido atrás de um botão com
  `aria-expanded`), e contraste de texto conforme a FR-010. Também MUST atender, de forma verificável:
  2.4.11 (o elemento focado nunca fica totalmente encoberto pelo cabeçalho fixo; a rolagem
  reserva o espaço dele, por exemplo com `scroll-padding-top`), 2.5.8 (alvos clicáveis de pelo
  menos 24 × 24 px, ou com o espaçamento equivalente) e 3.3.8 (o login do site aceita colar e
  gerenciador de senhas, com `autocomplete="username"` e `autocomplete="current-password"`, sem
  bloqueio de colar nem teste cognitivo).

#### Painel e acessibilidade do editor

- **FR-043**: Todas as telas do construtor e dos cadastros MUST seguir WCAG 2.2 AA e MUST
  oferecer, para cada ação de arrastar, uma alternativa por teclado e uma alternativa por
  ponteiro simples, sem arrastar (botões ou menu "Ações"; WCAG 2.5.7) (inserir, mover antes/
  depois, mover para dentro/fora de colunas, excluir, desfazer). Depois de cada comando de
  teclado, de ponteiro ou de arrasto, o foco MUST ficar no nó afetado e o resultado MUST ser
  anunciado numa região `aria-live` em pt-BR, com o tipo do bloco, o contêiner e a posição reais;
  o motivo de um comando inválido MUST ser anunciado do mesmo jeito. Os critérios 2.4.11 e 2.5.8 da
  FR-042 valem também no editor: o nó focado no canvas e na Estrutura nunca fica totalmente
  encoberto pelas barras fixas do editor, e a alça "Arrastar", o botão "Ações" e as zonas de
  soltar têm alvo de pelo menos 24 × 24 px.
- **FR-044**: Todo o texto do painel, inclusive do construtor, e as mensagens de sistema do site
  público MUST estar em português do Brasil. Datas, horas e números exibidos (histórico de
  versões, "Salvo às", tamanhos de imagem, contagens do CSV, razões de contraste) MUST usar o
  formato pt-BR, por `Intl.DateTimeFormat` e `Intl.NumberFormat` com `pt-BR` (ex.: `04/12/2026
  14:32`, `1.234`, `2,3 MB`, `4,5:1`).
- **FR-045**: O construtor e o site público (casco, menu e bloco Diretório) MUST respeitar a
  preferência do sistema por menos animação: com `prefers-reduced-motion: reduce`, nenhuma
  transição ou animação, em CSS ou em JS, com duração maior que zero, inclusive a animação de
  soltura do arrasto. Não há exceções nesta fase.

#### Dados e backup

- **FR-046**: Páginas, versões, menu, cabeçalho, rodapé, tema, seções salvas, modelos de página,
  sessões de edição, diretório (itens, categorias e visibilidade) e imagens MUST entrar no backup
  e na restauração da fase 001, voltando todos ao mesmo momento. Restaurar um backup anterior a
  esta fase MUST criar as estruturas desta fase com a semente (página inicial, menu, cabeçalho,
  rodapé, tema e modelo padrão).
- **FR-047**: A segurança de conteúdo MUST ser preservada também na exibição: o site público
  MUST exibir o conteúdo publicado e a aparência escolhida sem aceitar nem executar nada que
  venha dele, mesmo que dados inválidos tenham chegado ao banco por outro caminho (ex.:
  restauração de backup antigo); nós inválidos MUST ser retirados e valores de aparência
  inválidos MUST ser descartados (nunca exibidos como vieram).

### Key Entities

- **Página**: título, endereço (slug), indicador de página inicial, indicador "somente com login", dono, área (opcional, FR-032), situação (rascunho, publicada, com alterações não publicadas, despublicada),
  estado de revisão à parte (nenhum, em revisão, devolvida; FR-020b), último comentário de
  devolução, conteúdo do rascunho, versão publicada atual, datas e autores da última edição e
  publicação.
- **Versão publicada**: cópia imutável do conteúdo de uma página, do menu, do cabeçalho, do
  rodapé ou do tema no momento da publicação, com número, data e autor; retenção conforme a
  FR-021.
- **Sessão de edição**: agrupamento dos salvamentos automáticos de uma pessoa num documento,
  para a auditoria (FR-017a, FR-035), com início, último salvamento e motivo do encerramento.
- **Bloco**: elemento da lista fechada, com tipo, versão de formato e campos validados; seções
  contêm outros blocos.
- **Menu de navegação**: lista ordenada de itens (página interna, link externo ou grupo), até 2
  níveis, com rascunho e versão publicada.
- **Layout global**: cabeçalho e rodapé do site, com rascunho e versão publicada; a permissão de
  layout cobre também o tema, os modelos e as seções salvas compartilhadas (FR-031).
- **Imagem**: arquivo enviado (PNG, JPEG ou WebP), com texto alternativo padrão, tamanho, tipo,
  quem enviou e onde é usada.
- **Departamento**: unidade da organização exibida no diretório (campos em FR-027), com
  departamento superior e área de permissão opcionais.
- **Sistema**: link para um sistema interno ou externo exibido no diretório (campos em FR-027).
- **Visibilidade dos campos do diretório**: para cada campo, público, só com login ou oculto.
- **Tema**: cores da marca, fonte, cantos e espaçamento base do site, com rascunho, versão
  publicada e histórico.
- **Seção salva**: seção montada guardada para reutilização, com nome, descrição, autora (dona)
  e tipo: pessoal (só a dona vê) ou compartilhada (FR-010c).
- **Modelo de página**: estrutura inicial para criar páginas, com nome (único), descrição e
  ordem na lista "Nova página" (FR-010c).
- **Categoria do diretório**: agrupamento de departamentos ou sistemas, com nome e ordem.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Uma pessoa da comunicação, sem treinamento além de uma demonstração de 10
  minutos, cria e publica uma página com seção de duas colunas, texto, imagem e botão em menos
  de 10 minutos na primeira tentativa (roteiro da demonstração, página-alvo e critério de
  aprovação no quickstart, cenário 2).
- **SC-002**: Uma alteração de menu, cabeçalho ou rodapé publicada aparece em todas as páginas do
  site na próxima navegação do visitante (o casco busca menu, cabeçalho e rodapé publicados ao
  carregar e a cada navegação, FR-037), sem recarregar a aba e sem nenhuma intervenção técnica.
- **SC-003**: 100% das informações institucionais do site público (links, contatos, departamentos,
  textos) podem ser alteradas pelo painel; nenhuma exige mudança de código.
- **SC-004**: Um visitante encontra um departamento ou sistema pelo diretório digitando parte de
  qualquer campo de busca da FR-028, com a lista atualizada a cada tecla; a busca leva menos de
  500 ms por tecla para 2.000 itens, no escopo de medida definido na FR-028.
- **SC-005**: As páginas de referência (a página inicial da semente, em `#/`, e a página de
  referência "todos os blocos", com todos os blocos e estilos) abrem por completo em menos de
  2 segundos, sem contar as imagens do conteúdo, e a primeira visita à página inicial transfere no
  máximo 500 KiB (512.000 bytes), sem contar as imagens do conteúdo (o construtor não pesa para o
  visitante). Condições de medição: e2e com cache limpo e rede emulada de 10 Mbit/s e 20 ms de
  RTT; "por completo" = evento `load` da página com as imagens do conteúdo (`/media/site/*`) fora
  da medida (bloqueadas no e2e), seguido de 500 ms sem requisição pendente.
- **SC-006**: 100% das telas do site público e do construtor passam na verificação automática de
  acessibilidade WCAG 2.2 AA, e uma página completa pode ser montada e publicada só com teclado.
- **SC-007**: 100% das tentativas de gravar conteúdo fora da lista fechada (bloco desconhecido,
  link com esquema proibido, campo extra, HTML livre) são recusadas pelo servidor.
- **SC-008**: 100% das operações listadas na FR-035 (inclusive tema, seções salvas, modelos e
  exportação do diretório) geram exatamente um evento de auditoria (com as exceções da FR-035:
  sessão de salvamento automático e importação CSV), e 100% das operações testadas sem
  permissão são recusadas.
- **SC-009**: Depois de restaurar um backup, páginas, menu, cabeçalho, rodapé, tema, seções
  salvas, modelos, diretório e imagens voltam exatamente ao estado do momento do backup.

## Assumptions

- Rascunho, pré-visualização, publicação e histórico valem igualmente para páginas, menu,
  cabeçalho, rodapé e tema (um único modelo mental; o sistema antigo não tinha pré-visualização de
  menu).
- O texto é estruturado e limitado (FR-008), não HTML livre; isso dispensa um bloco de HTML e
  reduz o risco de conteúdo malicioso.
- Histórico limitado conforme a FR-021, para conter o tamanho do banco e dos backups.
- O endereço da página fica fixo depois da primeira publicação; não há redirecionamento de
  endereços antigos nesta fase.
- Qualquer página pode ser a inicial (regras da inicial na FR-004).
- A busca desta fase segue a FR-029.
- Na fase 005, as imagens do site serão migradas para a biblioteca de mídia sem quebrar as
  páginas que as usam; essa obrigação é da spec 005. Nesta fase, a FR-015 só garante a
  referência por id estável que torna a migração possível.
- Menu e layout global têm permissões próprias, sem dono nem área.
- Não há agendamento de publicação nesta fase (pode vir com as notícias na 003).
- O tema inicial segue a identidade visual do Nexhub; não há tema escuro nesta fase. Ficam fora:
  posicionamento livre por pixel, redimensionar colunas arrastando, efeitos ao passar o mouse,
  animações personalizadas e edição de texto direto na página (o texto é editado no painel de
  propriedades).
- A camada de liberdade é entregue em duas etapas dentro desta fase: (1) construtor, árvore de
  blocos, propriedades, estilos e opções por tamanho de tela; (2) tema global, seções salvas e
  modelos.
- Um único idioma (português do Brasil).
- Páginas montadas não ficam disponíveis sem conexão; o cache sem conexão obrigatório é o das
  notícias (fase 003).
- O carrossel de gestores e qualquer bloco com fotos de pessoas ficam para fase própria, por
  envolver dados pessoais.
- Depende da fase 001: contas, perfis e matriz de permissões, áreas, auditoria, backup,
  configuração do nome do site, site público mínimo e app instalável.
- O sistema legado e o site de referência servem só como referência funcional; nada é copiado.
