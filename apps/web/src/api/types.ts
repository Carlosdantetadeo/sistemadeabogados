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
export interface TaskView { id: string; caseId: string; title: string; assigneeId: string; dueOn?: string; status: 'pending' | 'in_progress' | 'completed' | 'cancelled'; version: number }
export interface DeadlineView { id: string; caseId: string; title: string; dueOn: string; status: 'pending_verification' | 'active' | 'filed' | 'overdue_unfiled' | 'cancelled'; version: number }
