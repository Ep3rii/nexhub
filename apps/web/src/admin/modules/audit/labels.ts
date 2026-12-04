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
};

const RESOURCES: Record<string, string> = {
  "access.users": "Usuários",
  "access.roles": "Perfis e permissões",
  "access.areas": "Áreas",
  "system.settings": "Configurações",
  "backup.runs": "Backups",
  "audit.events": "Auditoria",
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
