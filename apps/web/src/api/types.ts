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
  responsibleId?: string; followupId?: string; backupId?: string; nextAction?: string; physicalLocation?: string; version: number;
  judicialNumber?: string; authority?: string; judicial?: JudicialRecord;
}
export type JudicialFieldKey = 'numero' | 'organo' | 'distrito' | 'juez' | 'especialista' | 'fechaInicio' | 'proceso' | 'observacion' | 'especialidad' | 'materia' | 'estado' | 'etapa' | 'fechaConclusion' | 'ubicacion' | 'motivoConclusion' | 'sumilla';
export type JudicialFields = Partial<Record<JudicialFieldKey, string>>;
export interface JudicialParty { rol: string; tipoPersona?: 'NATURAL' | 'JURIDICA'; nombre: string }
export interface JudicialAction { key: string; fecha: string; hora?: string; resolucion?: string; tipoNotificacion?: string; acto?: string; fojas?: string; proveido?: string; sumilla?: string; descripcion?: string; exists: boolean }
export interface JudicialRecord { fields: JudicialFields; parties: JudicialParty[]; source?: 'text' | 'ocr'; importedAt?: string }
export interface JudicialDraft { source: 'text' | 'ocr'; currentNumber?: string; fields: JudicialFields; parties: JudicialParty[]; actions: JudicialAction[]; recognized: number; warnings: string[] }
export interface JudicialImportResult { case: CaseView; createdActivities: number; skippedActivities: number; warnings: string[] }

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
  ocrJobId?: string; ocrStatus?: OCRStatus;
}
export type OCRStatus = 'queued' | 'processing' | 'needs_review' | 'reviewed' | 'failed';
export interface OCRPage { page: number; rawText: string; reviewedText?: string; confidence?: number }
export interface OCRJobView { id: string; sourceVersionId: string; status: OCRStatus; engine?: string; engineVersion?: string; pages: OCRPage[]; nextPage?: number; errorCode?: string; revision: number }
export interface DocumentVersionView { id: string; documentId: string; sequence: number; authorId: string; createdAt: string; sha256: string; mime: string; sizeBytes: number; reviewStatus: 'pending' | 'reviewed' }
export interface UploadView {
  id: string; caseId: string; status: 'quarantine' | 'analyzing' | 'preview_ready' | 'rejected' | 'incorporated'; sha256?: string; previewAvailable: boolean; reason?: string; version: number;
  upload?: {url: string; method?: string; headers?: Record<string, string>; fields: Record<string, string>; expiresAt: string};
}
// ---------- Finanzas (etapa 3) ----------
export type Money = string;
export interface FeeAgreementView { id: string; caseId: string; currency: string; fixedAmount?: Money; successCondition?: string; successPercentage?: string; status: string; createdBy: string; version: number }
export interface InstallmentStatusView {
  id: string; feeAgreementId: string; kind: string; dueOn?: string; amount: Money; status: 'pending' | 'partial' | 'paid' | 'overdue' | 'cancelled'; notes?: string;
  registeredBy: string; approvedBy?: string; version: number; paid: Money; balance: Money; overdue: boolean;
}
export interface ReceivableView extends InstallmentStatusView { caseId: string; caseCode: string; caseTitle: string; clientName?: string; currency: string; agreementVersion: number }
export interface ReceiptStatusView { id: string; feeAgreementId: string; installmentId?: string; amount: Money; currency: string; date: string; reference: string; registeredBy: string; reversesId?: string; reversed?: boolean }
export interface PaymentStatusView { id: string; invoiceId: string; amount: Money; currency: string; date: string; reference: string; reversesId?: string; reversed?: boolean }
export interface BillingStatus {
  id: string; projectId: string; currency: string; status: 'draft' | 'confirmed' | 'cancelled'; version: number; total: Money; lineCount: number;
  invoice?: {id: string; documentType?: string; externalReference?: string; issuedOn?: string; dueOn?: string; version: number; paid: Money; balance: Money; overdue: boolean; payments: PaymentStatusView[]};
}
export interface CaseFinanceView {
  caseId: string; agreement?: FeeAgreementView; installments?: InstallmentStatusView[]; receipts?: ReceiptStatusView[];
  totals?: {currency: string; scheduled: Money; received: Money; balance: Money; overdue: Money};
  costs: {currency: string; toApprove: Money; toApproveCount: number; toBill: Money; inBilling: Money; billed: Money}[];
  billing: BillingStatus[];
}
export interface CostView {
  id: string; caseId: string; description: string; amount: Money; currency: string; registeredBy: string; approval: 'registered' | 'approved' | 'rejected';
  billing: 'pending' | 'reserved' | 'invoiced' | 'cancelled'; version: number; category?: string; date?: string; quantity?: string; unitPrice?: Money;
  reimbursable?: boolean; approvedBy?: string; originalCostId?: string; caseCode?: string; caseTitle?: string;
}
export interface FinanceSummary {
  today: string; costsToApprove: number;
  currencies: {currency: string; receivable: Money; overdue: Money; collectedMonth: Money; costsToBill: Money; invoicedOutstanding: Money}[];
  cases: {caseId: string; caseCode: string; caseTitle: string; clientName?: string; currency: string; scheduled: Money; received: Money; balance: Money; overdue: Money; nextDueOn?: string}[];
}
