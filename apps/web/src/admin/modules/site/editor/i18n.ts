import type { DocScope } from "@nexhub/shared/site/doc";
import { LAYOUT_NAME } from "../layout/parts.ts";

/**
 * Textos em pt-BR do `EditorScreen` (T090; FR-044, research R10). As peças do editor (paleta,
 * Estrutura, canvas, campos, salvamento automático) trazem os próprios textos, também em pt-BR;
 * aqui ficam os da tela que as junta: barra de ações, dados da página, painéis e mensagens de
 * abertura (inclusive a do formato mais novo que o conhecido, FR-013). O botão de gravação manual
 * se chama "Salvar". `editorText` troca os textos que falam da página no cabeçalho e no rodapé.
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
  panelsLeftReadOnly: "Estrutura do documento",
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
  brokenLinks: "Há links para páginas indisponíveis",
  brokenLinksBody:
    "Eles não aparecem no site. Publique a página de destino ou escolha outro destino nestes blocos:",
  confirmBeforePreview: "Clique em Salvar para confirmar as alterações recuperadas antes de pré-visualizar.",
  decideRecovery: "Recupere ou descarte essas alterações para continuar editando.",
  recoveredInvalid: "A cópia guardada neste navegador não pôde ser lida e foi descartada.",
  noPages:
    "Seu perfil não pode ver as páginas do site, por isso não dá para escolher páginas nem imagens aqui.",
  readOnly: "Você pode ver esta página, mas não editá-la. As alterações não serão salvas.",
} as const;

type Widen<T> = T extends string ? string : T;
export type EditorText = { [K in keyof typeof EDITOR_TEXT]: Widen<(typeof EDITOR_TEXT)[K]> } & {
  /** Aviso de conflito (sem ele, vale o da página em `autosave/messages.ts`). */
  conflict?: string;
};

function layoutText(name: string): EditorText {
  return {
    ...EDITOR_TEXT,
    heading: () => `Editar ${name}`,
    fallbackHeading: `Editar ${name}`,
    back: "Voltar para o layout",
    newerFormat: `O ${name} não pode ser editado nesta versão do Nexhub`,
    newerFormatBody: `Ele usa blocos num formato mais novo que o conhecido por esta instalação (por exemplo, depois de restaurar um backup de uma versão mais nova). Atualize o Nexhub para editá-lo; o ${name} publicado continua no ar.`,
    invalidDoc: `Não foi possível abrir o rascunho do ${name} no editor.`,
    wrongScope: `Este documento não é o conteúdo do ${name}.`,
    readOnly: `Você pode ver o ${name}, mas não editá-lo.`,
    conflict: `Outra pessoa (ou outra aba) salvou o ${name}. Recarregue para ver a versão atual; suas alterações ficam guardadas neste navegador.`,
  };
}

const TEXT: Partial<Record<DocScope, EditorText>> = {
  header: layoutText(LAYOUT_NAME.header),
  footer: layoutText(LAYOUT_NAME.footer),
};

/** Textos do editor para o documento editado (página, cabeçalho ou rodapé). */
export function editorText(scope: DocScope): EditorText {
  return TEXT[scope] ?? EDITOR_TEXT;
}
