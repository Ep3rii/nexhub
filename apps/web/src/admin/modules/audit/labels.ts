/** Nomes em português das ações e recursos da auditoria; o código técnico aparece nos detalhes. */

const ACTIONS: Record<string, string> = {
  "auth.login": "Entrada no painel",
  "auth.logout": "Saída do painel",
  "auth.password": "Troca da própria senha",
  "auth.admin_password_reset": "Senha de administrador redefinida no servidor",
  "auth.origin": "Requisição recusada: origem inválida",
  "auth.csrf": "Requisição recusada: token de segurança (CSRF) inválido",
  "auth.must_change_password": "Ação bloqueada: troca de senha obrigatória pendente",
  "access.ip_denied": "Acesso recusado pela faixa de IP",
  "access.user.create": "Usuário criado",
  "access.user.update": "Usuário alterado",
  "access.user.delete": "Usuário excluído",
  "access.user.reset_password": "Senha temporária gerada",
  "access.role.create": "Perfil criado",
  "access.role.update": "Perfil alterado",
  "access.role.delete": "Perfil excluído",
  "access.area.create": "Área criada",
  "access.area.update": "Área alterada",
  "access.area.delete": "Área excluída",
  "system.bootstrap": "Instalação",
  "system.settings.security": "Parâmetros de segurança alterados",
  "system.settings.ip_ranges": "Faixas de IP alteradas",
  "system.settings.site": "Nome do site alterado",
  "settings.ip_ranges_reset": "Faixas de IP restauradas no servidor",
  "backup.create": "Backup gerado",
  "backup.delete": "Backup excluído",
  "backup.download": "Backup baixado",
  "backup.upload": "Backup enviado",
  "backup.schedule": "Agendamento de backup alterado",
  "backup.password_change": "Senha de backup trocada",
  "backup.restore": "Restauração de backup",
  "audit.export": "Auditoria exportada",
  "audit.retention": "Limpeza da auditoria (365 dias)",
  "site.page.create": "Página criada",
  "site.page.update": "Página alterada",
  "site.page.submit": "Página enviada para revisão",
  "site.page.return": "Página devolvida ao autor",
  "site.page.publish": "Página publicada",
  "site.page.unpublish": "Página despublicada",
  "site.page.restore": "Versão da página restaurada",
  "site.page.sethome": "Página inicial definida",
  "site.page.delete": "Página excluída",
  "site.nav.update": "Menu do site alterado",
  "site.nav.publish": "Menu do site publicado",
  "site.nav.restore": "Versão do menu do site restaurada",
  "site.header.update": "Cabeçalho alterado",
  "site.header.publish": "Cabeçalho publicado",
  "site.header.restore": "Versão do cabeçalho restaurada",
  "site.footer.update": "Rodapé alterado",
  "site.footer.publish": "Rodapé publicado",
  "site.footer.restore": "Versão do rodapé restaurada",
  "site.theme.update": "Tema alterado",
  "site.theme.publish": "Tema publicado",
  "site.theme.restore": "Versão do tema restaurada",
  "site.section.create": "Seção salva criada",
  "site.section.update": "Seção salva alterada",
  "site.section.delete": "Seção salva excluída",
  "site.template.create": "Modelo de página criado",
  "site.template.update": "Modelo de página alterado",
  "site.template.delete": "Modelo de página excluído",
  "site.image.upload": "Imagem enviada",
  "site.image.update": "Imagem alterada",
  "site.image.delete": "Imagem excluída",
  "directory.department.create": "Departamento criado",
  "directory.department.update": "Departamento alterado",
  "directory.department.delete": "Departamento excluído",
  "directory.system.create": "Sistema criado",
  "directory.system.update": "Sistema alterado",
  "directory.system.delete": "Sistema excluído",
  "directory.category.create": "Categoria do diretório criada",
  "directory.category.update": "Categoria do diretório alterada",
  "directory.category.delete": "Categoria do diretório excluída",
  "directory.reorder": "Ordem do diretório alterada",
  "directory.visibility.update": "Visibilidade do diretório alterada",
  // recusas de rota só do Administrador saem como `<módulo>.<método>`; no diretório, só a visibilidade
  "directory.get": "Sem permissão: Visibilidade do diretório (ver)",
  "directory.put": "Sem permissão: Visibilidade do diretório (editar)",
  "directory.import": "Diretório importado (CSV)",
  "directory.export": "Diretório exportado (CSV)",
};

/** As mesmas ações feitas pelo login do site público (`summary.canal = "site"`). */
const SITE_CHANNEL_ACTIONS: Record<string, string> = {
  "auth.login": "Entrada no site",
  "auth.logout": "Saída do site",
  "auth.password": "Troca da própria senha no site",
};

/** No filtro, uma ação só reúne os eventos do painel e do site. */
const FILTER_ACTIONS: Record<string, string> = {
  "auth.login": "Entrada no painel ou no site",
  "auth.logout": "Saída do painel ou do site",
};

const RESOURCES: Record<string, string> = {
  "access.users": "Usuários",
  "access.roles": "Perfis e permissões",
  "access.areas": "Áreas",
  "system.settings": "Configurações",
  "backup.runs": "Backups",
  "audit.events": "Auditoria",
  "site.pages": "Páginas do site",
  "site.navigation": "Menu do site",
  "site.layout": "Cabeçalho, rodapé, tema, modelos e seções compartilhadas",
  "directory.entries": "Diretório",
  "directory.settings": "Visibilidade do diretório",
};

const VERBS: Record<string, string> = {
  view: "ver",
  create: "criar",
  edit: "editar",
  delete: "excluir",
  publish: "publicar",
};

export function resourceLabel(resource: string): string {
  return RESOURCES[resource] ?? resource;
}

/** Ação conhecida, ou "Sem permissão: <recurso> (ver)" para as recusas da matriz. */
export function actionLabel(action: string): string {
  const known = ACTIONS[action];
  if (known) return known;
  const dot = action.lastIndexOf(".");
  const verb = VERBS[action.slice(dot + 1)];
  const resource = RESOURCES[action.slice(0, dot)];
  if (verb && resource) return `Sem permissão: ${resource} (${verb})`;
  return action;
}

/** Nome da ação de um evento: o login do site público usa as mesmas ações do painel. */
export function eventLabel(event: { action: string; summary: Record<string, unknown> }): string {
  const site = event.summary.canal === "site" ? SITE_CHANNEL_ACTIONS[event.action] : undefined;
  return site ?? actionLabel(event.action);
}

/** Nome da ação na lista do filtro. */
export function filterLabel(action: string): string {
  return FILTER_ACTIONS[action] ?? actionLabel(action);
}
