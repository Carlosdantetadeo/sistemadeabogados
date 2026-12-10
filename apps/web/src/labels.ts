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

export const activityTypes: Record<string, string> = {escrito: 'Escrito presentado', resolucion: 'Resolución recibida', audiencia: 'Audiencia o diligencia', reunion: 'Reunión con el cliente', llamada: 'Llamada o correo', investigacion: 'Estudio o investigación', otro: 'Otra actuación'};
export const taskStatusLabel: Record<string, string> = {pending: 'Pendiente', in_progress: 'En curso', completed: 'Hecha', cancelled: 'Cancelada'};
export const priorityLabel: Record<string, string> = {low: 'Baja', normal: 'Normal', high: 'Alta'};
export const deadlineStatusLabel: Record<string, string> = {pending_verification: 'Por verificar', active: 'Vigente', filed: 'Presentado', overdue_unfiled: 'Vencido sin presentar', cancelled: 'Anulado'};
export const auditActionLabel: Record<string, string> = {
  createCase: 'Creó el expediente', updateCase: 'Editó la ficha', transitionCase: 'Cambió el estado', transferCase: 'Transfirió el responsable',
  createGrant: 'Dio un acceso', revokeGrant: 'Retiró un acceso', createDelegation: 'Delegó temporalmente',
  createActivity: 'Registró una actuación', updateActivity: 'Corrigió una actuación', createTask: 'Creó una tarea', updateTask: 'Actualizó una tarea',
  createHearing: 'Programó una audiencia', createNotice: 'Registró una notificación', resolveNotice: 'Trató una notificación',
  createDeadline: 'Registró un plazo', updateDeadline: 'Corrigió un plazo', verifyDeadline: 'Verificó un plazo', transitionDeadline: 'Cambió el estado de un plazo',
};
/** Fecha y hora en Lima a partir de un ISO. */
export const fmtDateTime = (s?: string) => s ? new Intl.DateTimeFormat('es-PE', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Lima'}).format(new Date(s)) : '—';
/** Fecha civil (YYYY-MM-DD) sin desplazar por zona horaria. */
export const fmtDay = (d?: string) => d ? new Intl.DateTimeFormat('es-PE', {weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC'}).format(new Date(d + 'T12:00:00Z')) : '—';
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const daysUntil = (d: string) => Math.round((Date.parse(d + 'T12:00:00Z') - Date.parse(today() + 'T12:00:00Z')) / 86400000);

// ---------- Finanzas ----------
export const installmentKind: Record<string, string> = {anticipo: 'Anticipo', cuota: 'Cuota', hito: 'Hito procesal', bono_exito: 'Bono de éxito', otro: 'Otro'};
export const costCategory: Record<string, string> = {court_fees: 'Tasas y aranceles', expenses: 'Gastos (copias, movilidad, notaría…)', fees: 'Honorarios de terceros', other: 'Otro'};
export const documentTypes = ['Factura', 'Boleta', 'Recibo por honorarios', 'Nota', 'Otro'];
/** Importe en su moneda: S/ 1,234.50 · US$ 300.00 (sin mezclar monedas). */
export const fmtMoney = (amount?: string | number, currency = 'PEN') => {
  const n = Number(amount ?? 0);
  return new Intl.NumberFormat('es-PE', {style: 'currency', currency, currencyDisplay: 'symbol', minimumFractionDigits: 2}).format(n).replace('USD', 'US$');
};
/** Convierte lo escrito por la persona («1,500», «1500.5») al formato exacto de la API («1500.50»). */
export function toMoney(raw: string, allowZero = false): string | null {
  const s = raw.trim().replace(/\s/g, '').replace(/^S\/\.?|^US\$|^\$/i, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [i, d = ''] = s.split('.'), v = `${String(Number(i))}.${(d + '00').slice(0, 2)}`;
  return !allowZero && Number(v) === 0 ? null : v;
}
