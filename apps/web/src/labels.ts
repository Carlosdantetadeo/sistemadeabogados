import type {Action, CaseStatus, ClientType, ProjectKind, ProjectStatus, Role} from './api/types';

export const roleLabel: Record<Role, string> = {superadmin: 'Superadministrador', manager: 'Gerente', lawyer: 'Abogado', assistant: 'Asistente', client: 'Cliente'};
export const clientTypeLabel: Record<ClientType, string> = {person: 'Persona', company: 'Empresa'};
export const kindLabel: Record<ProjectKind, string> = {personal: 'Personal', business: 'Empresarial'};
export const projectStatusLabel: Record<ProjectStatus, string> = {draft: 'Borrador', active: 'Activo', suspended: 'Suspendido', closed: 'Cerrado'};
export const caseStatusLabel: Record<CaseStatus, string> = {draft: 'Borrador', open: 'Abierto', in_progress: 'En trámite', suspended: 'Suspendido', closed: 'Cerrado'};
export const caseTypeLabel: Record<string, string> = {judicial: 'Judicial', extrajudicial: 'Extrajudicial'};
export const functionLabel: Record<string, string> = {responsible: 'Responsable', followup: 'Seguimiento', backup: 'Suplente', creator: 'Creador', collaborator: 'Colaborador', delegate: 'Delegado', support: 'Soporte excepcional'};
export const actionLabel: Record<Action, string> = {
  read: 'Consultar', download: 'Descargar', edit: 'Editar', activity: 'Actuaciones', upload: 'Cargar documentos', tasks: 'Tareas',
  propose_deadline: 'Proponer plazos', verify_deadline: 'Verificar plazos', publish: 'Publicar', audit: 'Ver historial',
  manage_access: 'Gestionar accesos', economic: 'Economía', delete_document: 'Dar de baja documentos', create: 'Crear',
};
/** Acciones que admite cada perfil (apps/api/src/policy.ts → maximum). */
export const maxActions: Record<Role, Action[]> = {
  superadmin: ['read', 'download', 'edit', 'activity', 'upload', 'tasks', 'propose_deadline', 'publish', 'audit', 'manage_access', 'economic', 'delete_document', 'create'],
  manager: ['read', 'download', 'edit', 'activity', 'upload', 'tasks', 'propose_deadline', 'publish', 'audit', 'manage_access', 'economic', 'create'],
  lawyer: ['read', 'download', 'edit', 'activity', 'upload', 'tasks', 'propose_deadline', 'verify_deadline', 'publish', 'audit', 'create'],
  assistant: ['read', 'download', 'upload', 'tasks', 'propose_deadline', 'audit'],
  client: ['read', 'download'],
};
export const matters = ['Civil', 'Comercial', 'Familia y sucesiones', 'Laboral', 'Penal', 'Tributario', 'Administrativo', 'Constitucional', 'Otra'];

export const isDirection = (r?: Role) => r === 'manager' || r === 'superadmin';
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '··';
export const fmtDate = (s?: string) => s ? new Intl.DateTimeFormat('es-PE', {day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Lima'}).format(new Date(s.length === 10 ? s + 'T12:00:00Z' : s)) : '—';
export const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Lima'}).format(new Date());

/** Perfiles que pueden llevar un caso o un expediente (abogado líder, responsable legal): en un estudio pequeño, la dirección también ejerce. */
export const practicing = (role?: string) => role === 'lawyer' || role === 'manager' || role === 'superadmin';
