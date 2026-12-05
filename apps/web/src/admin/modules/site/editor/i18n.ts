/**
 * Textos em pt-BR do `EditorScreen` (T090; FR-044, research R10). As peças do editor (paleta,
 * Estrutura, canvas, campos, salvamento automático) trazem os próprios textos, também em pt-BR;
 * aqui ficam os da tela que as junta: barra de ações, dados da página, painéis e mensagens de
 * abertura (inclusive a do formato mais novo que o conhecido, FR-013). O botão de gravação manual
 * se chama "Salvar".
 */
export const EDITOR_TEXT = {
  /** Título da tela (`<h1>`). */
  heading: (title: string) => (title.trim() ? `Editar: ${title.trim()}` : "Editar página"),
  fallbackHeading: "Editar página",
  back: "Voltar para a página",
  loading: "Carregando o editor…",
  notFound: "Página não encontrada.",

  // barra de ações
  toolbar: "Ações do editor",
  undo: "Desfazer",
  redo: "Refazer",
  undoHint: "Desfazer (Ctrl+Z)",
  redoHint: "Refazer (Ctrl+Shift+Z)",
  save: "Salvar",
  saved: (time: string) => `Rascunho salvo às ${time}.`,
  preview: "Pré-visualizar",
  previewHint: "Salva o rascunho e abre a pré-visualização",

  // dados da página
  pageSettings: "Dados da página",
  title: "Título da página",
  titleRequired: "Informe o título da página.",
  loginOnly: "Somente para quem entrou no site",
  loginOnlyHint: "Visitantes sem login veem o aviso para entrar.",

  // painéis e histórico
  panelsLeft: "Blocos e Estrutura",
  panelsRight: "Propriedades do bloco",
  undone: "Alteração desfeita.",
  redone: "Alteração refeita.",

  // abertura e formato (FR-013)
  migrated:
    "Este rascunho foi gravado num formato anterior e foi convertido para o formato atual. Ele só é regravado no próximo salvamento.",
  newerFormat: "Esta página não pode ser editada nesta versão do Nexhub",
  newerFormatBody:
    "Ela usa blocos num formato mais novo que o conhecido por esta instalação (por exemplo, depois de restaurar um backup de uma versão mais nova). Atualize o Nexhub para editá-la; a página publicada continua no ar.",
  invalidDoc: "Não foi possível abrir o rascunho desta página no editor.",
  wrongScope: "Este documento não é o conteúdo de uma página.",

  // erros do Salvar manual e da pré-visualização
  saveFailed: "Não foi possível salvar.",
  recoveredInvalid: "A cópia guardada neste navegador não pôde ser lida e foi descartada.",
  readOnly: "Você pode ver esta página, mas não editá-la. As alterações não serão salvas.",
} as const;
