import { formatNumber } from "./format.ts";

/**
 * Mensagens de sistema do site público, em pt-BR (T030; SC-003, FR-009, FR-037, FR-037a,
 * FR-041, FR-042; research R16, R17, R20).
 *
 * Módulo puro e sem Zod: liberado para o casco público (o `pt-BR.ts` da 001 importa o Zod e fica
 * fora do bundle do site, `bundle.test.ts`). É a **lista fechada** dos textos que o casco
 * (`apps/web/src/public/**`) e os componentes neutros (`apps/web/src/site/**`) podem trazer
 * fixos no código; todo o resto (nome do site, menu, cabeçalho, rodapé, páginas, diretório) vem
 * do banco. O `public-shell-text.test.ts` (T102) confere os textos visíveis contra esta lista.
 *
 * Acrescentar uma mensagem exige atualizar também `site-messages.test.ts`: a lista é fechada de
 * propósito, para que nada institucional entre aqui por engano.
 */
export const siteMessages = Object.freeze({
  // ------------------------------------------------------------ casco e navegação (R20)
  skipToContent: "Pular para o conteúdo",
  menu: "Menu",
  closeMenu: "Fechar menu",
  mainNav: "Navegação principal",
  loading: "Carregando…",
  backToHome: "Voltar ao início",

  // ------------------------------------------------------------ página não encontrada (FR-038)
  notFoundTitle: "Página não encontrada",
  notFoundText: "O endereço acessado não existe ou não está disponível.",

  // ------------------------------------------------------------ sem rede (FR-041, R16)
  offlineTitle: "Sem conexão",
  offline: "Sem conexão. Verifique a rede e tente de novo.",
  tryAgain: "Tentar de novo",
  loadError: "Não foi possível carregar o conteúdo. Tente de novo em instantes.",

  // ------------------------------------------------------------ página "somente com login" (FR-037a)
  loginRequiredTitle: "Conteúdo para quem entrou",
  loginRequired: "Esta página é exibida apenas para quem entrou com a sua conta.",
  loginRequiredAction: "Entrar para ver a página",
  sessionEnded: "Sua sessão terminou. Entre novamente.",

  // ------------------------------------------------------------ entrar e sair (FR-037b, FR-042)
  login: "Entrar",
  loginTitle: "Entrar no site",
  logout: "Sair",
  username: "Usuário",
  password: "Senha",
  showPassword: "Mostrar senha",
  hidePassword: "Ocultar senha",
  adminNotice: "Administradores entram pelo painel, não pelo site.",
  invalidCredentials: "Usuário ou senha inválidos.",
  locked: "Muitas tentativas sem sucesso. O acesso foi bloqueado temporariamente.",
  forgotPassword: "Esqueceu a senha? Peça a um administrador uma senha temporária.",

  // ------------------------------------------------------------ troca obrigatória de senha (FR-037b)
  changePasswordTitle: "Defina uma nova senha",
  changePasswordNotice: "Antes de continuar, troque a senha recebida por uma só sua.",
  currentPassword: "Senha atual",
  newPassword: "Nova senha",
  confirmPassword: "Confirmação",
  passwordMismatch: "A confirmação não confere com a nova senha.",
  currentPasswordRequired: "Informe a senha atual.",
  passwordLengthOk: "Tamanho mínimo atingido.",
  savePassword: "Salvar nova senha",
  passwordChanged: "Senha alterada.",

  // ------------------------------------------------------------ links (FR-009, blocks.md)
  newTab: "(abre em nova aba)",

  // ------------------------------------------------------------ diretório (US4, FR-029, blocks.md)
  directorySearch: "Buscar",
  directoryDepartments: "Departamentos",
  directorySystems: "Sistemas",
  directoryPhone: "Telefone",
  directoryEmail: "E-mail",
  directoryLocation: "Local",
  directoryExtension: "Ramal",
  directoryHours: "Horário",
  directoryManager: "Responsável",
  directoryParent: "Vinculado a",
  directoryDepartment: "Departamento",
  directoryType: "Tipo",
  directoryInternal: "Interno",
  directoryExternal: "Externo",
  directoryAccess: "Acessar",
  directoryEmpty: "Nenhum item no diretório.",
});

export type SiteMessageKey = keyof typeof siteMessages;

// ---------------------------------------------------------------- mensagens com valores

/** "1 resultado", "1.234 resultados" — anunciado na região de status do diretório (FR-029). */
export function directoryResults(count: number): string {
  return `${formatNumber(count)} ${count === 1 ? "resultado" : "resultados"}`;
}

/** Busca sem resultado no diretório (blocks.md, "Directory"; US4-3). */
export function directoryNoResults(term: string): string {
  return `Nada encontrado para "${term.trim()}"`;
}

/** "Tente novamente em 1 minuto e 5 segundos." — contagem do bloqueio no login (FR-042). */
export function retryIn(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const min = Math.floor(s / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (min > 0) parts.push(`${formatNumber(min)} ${min === 1 ? "minuto" : "minutos"}`);
  if (sec > 0 || min === 0) parts.push(`${formatNumber(sec)} ${sec === 1 ? "segundo" : "segundos"}`);
  return `Tente novamente em ${parts.join(" e ")}.`;
}

/** "3 de 12 caracteres." — indicador da política de senha na troca obrigatória. */
export function passwordLength(length: number, min: number): string {
  return `${formatNumber(length)} de ${formatNumber(min)} caracteres.`;
}

/** Título da aba: "<título> — <nome do site>" (FR-040); sem título, só o nome do site. */
export function documentTitle(title: string | null | undefined, siteName: string): string {
  const t = title?.trim();
  return t ? `${t} — ${siteName}` : siteName;
}

// ---------------------------------------------------------------- lista fechada

/** Todos os textos fixos do site, para o teste de SC-003 (T102). */
export const SITE_MESSAGE_TEXTS: readonly string[] = Object.freeze(Object.values(siteMessages));

const textSet: ReadonlySet<string> = new Set(SITE_MESSAGE_TEXTS);

/** `true` quando o texto (sem espaços nas pontas) é uma mensagem de sistema do site. */
export function isSiteMessage(text: string): boolean {
  return textSet.has(text.trim());
}
