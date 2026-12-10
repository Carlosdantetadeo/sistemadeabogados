// Tipos de las respuestas de la API (contracts/contract_v2.py → openapi.yaml).
export type Role = 'manager' | 'superadmin' | 'lawyer' | 'assistant' | 'client';
export type StaffRole = Exclude<Role, 'client'>;

export interface UserView { id: string; name: string; email?: string; role: Role; active: boolean; custodian?: boolean; version: number }
export interface SessionView { user: UserView; firmId: string; mfaRequired: boolean; globalOperationalAccess: boolean }
export interface StaffView { id: string; name: string; role: StaffRole }

export type ClientType = 'person' | 'company';
export interface ClientView { id: string; name: string; type: ClientType; archived: boolean; version: number }
export interface ClientLookup { id: string; name: string }

export type ProjectKind = 'personal' | 'business';
export type ProjectStatus = 'draft' | 'active' | 'suspended' | 'closed';
export interface ProjectView {
  id: string; code: string; name: string; kind: ProjectKind; companyName?: string; matter?: string;
  clientId: string; clientName: string; leadId: string; leadName: string; partnerId?: string; status: ProjectStatus; version: number;
}
export interface ProjectPage { items: ProjectView[]; nextCursor: string | null; totalAuthorized: number; allowedFilters: { clients: ClientLookup[]; leads: { id: string; name: string }[] } }

export type CaseStatus = 'draft' | 'open' | 'in_progress' | 'suspended' | 'closed';
export interface CaseView {
  id: string; projectId: string; code: string; title: string; type?: string; stage?: string; status: CaseStatus;
  responsibleId?: string; followupId?: string; backupId?: string; nextAction?: string; version: number;
}

export type Action = 'read' | 'download' | 'edit' | 'activity' | 'upload' | 'tasks' | 'propose_deadline' | 'verify_deadline' | 'publish' | 'audit' | 'manage_access' | 'economic' | 'delete_document' | 'create';
export interface GrantView { id: string; userId: string; caseId: string; effectiveActions: Action[]; validFrom: string; validUntil?: string; version: number }
export interface AssignmentView { id: string; caseId: string; userId: string; function: string; validFrom: string; validUntil?: string; grantedBy: string; reason: string }
export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';
export type Priority = 'low' | 'normal' | 'high';
export interface TaskView { id: string; caseId: string; title: string; assigneeId: string; dueOn?: string; dueAt?: string; timezone?: string; priority?: Priority; status: TaskStatus; version: number }
export type DeadlineStatus = 'pending_verification' | 'active' | 'filed' | 'overdue_unfiled' | 'cancelled';
export interface DeadlineView {
  id: string; caseId: string; noticeId: string; revisionId: string; title: string; dueOn: string; registeredBy: string; verifiedBy?: string;
  responsibleId?: string; backupId?: string; basis?: string; cutoffTime?: string; filedAt?: string; status: DeadlineStatus; version: number;
}
export interface ActivityView { id: string; caseId: string; revisionId: string; type?: string; title: string; description: string; occurredAt: string; nextAction?: string; documentIds?: string[]; authorId: string; version: number }
export interface HearingView { id: string; caseId: string; title: string; startsAt: string; timezone: string; version: number }
export interface NoticeView { id: string; caseId: string; source: string; title?: string; supportVersionId?: string; receivedAt: string; registeredAt: string; registeredBy: string; status: 'untreated' | 'treated'; version: number }
export interface AuditView { id: string; actorId: string; resourceId: string; action: string; occurredAt: string; result: string; reason?: string }
export interface AgendaItem {
  kind: 'task' | 'hearing' | 'deadline'; id: string; caseId: string; caseCode: string; caseTitle: string; title: string; date: string;
  time?: string; timezone?: string; status?: string; assigneeId?: string; priority?: Priority; overdue: boolean;
}
export interface MailboxView {
  id: string; alias: string; holderId?: string; responsibleId: string; backupId?: string; supervisorId?: string; checkTime: string; timezone: string;
  lastCheckOn?: string; lastNoticeCount?: number; version: number;
}
export interface CalendarView { id: string; name: string; timezone: string; nonWorkingDates: string[]; approved: boolean; version: number }
export interface DocumentView {
  id: string; caseId: string; title: string; classification: 'operational' | 'financial'; status: string; currentVersionId?: string; version: number;
  mime?: string; sizeBytes?: number; sequence?: number; updatedAt?: string; authorId?: string; reviewStatus?: 'pending' | 'reviewed';
}
export interface DocumentVersionView { id: string; documentId: string; sequence: number; authorId: string; createdAt: string; sha256: string; mime: string; sizeBytes: number; reviewStatus: 'pending' | 'reviewed' }
export interface UploadView {
  id: string; caseId: string; status: 'quarantine' | 'analyzing' | 'preview_ready' | 'rejected' | 'incorporated'; sha256?: string; previewAvailable: boolean; reason?: string; version: number;
  upload?: {url: string; method?: string; headers?: Record<string, string>; fields: Record<string, string>; expiresAt: string};
}
