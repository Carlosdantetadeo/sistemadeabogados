import {useEffect, useState} from 'react';
import {all, api} from './api/client';
import type {CaseView, ClientLookup, ClientView, ProjectView, StaffView} from './api/types';
import {useSession} from './auth/session';
import {caseTypeLabel, isDirection, kindLabel, matters, practicing, roleLabel, today} from './labels';
import {Field, FormDialog, Note, Reason, Select, invalid, useLoad} from './ui';

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const optional = (f: FormData, k: string) => text(f, k) || undefined;
const staffOptions = (xs: StaffView[], empty: string) => xs.length
  ? xs.map(s => <option key={s.id} value={s.id}>{s.name} · {roleLabel[s.role] ?? s.role}</option>)
  : <option value="">{empty}</option>;

/** Personal del estudio para elegir equipos; si el directorio no cargó, incluye al menos la cuenta actual y avisa. */
function useStaff() {
  const {staff, staffError, reloadStaff, me} = useSession();
  const list = me && me.user.role !== 'client' && !staff.some(s => s.id === me.user.id) ? [...staff, {id: me.user.id, name: me.user.name, role: me.user.role as StaffView['role']}] : staff;
  const notice = staff.length === 0
    ? <div className="note staff-error" role="alert">No se pudo cargar el personal del estudio{staffError ? `: ${staffError}` : '.'} <button type="button" className="link-button" onClick={reloadStaff}>Reintentar</button></div>
    : null;
  return {staff: list, notice};
}

// ---------- Cliente ----------
export function ClientDialog({open, onClose, onSaved, client}: { open: boolean; onClose: () => void; onSaved: (c: ClientView) => void; client?: ClientView }) {
  return <FormDialog title={client ? 'Editar cliente' : 'Registrar cliente'} open={open} onClose={onClose} submitLabel={client ? 'Guardar cambios' : 'Registrar'} onSubmit={async f => {
    const body: Record<string, unknown> = {name: text(f, 'name') || invalid('Indica el nombre o razón social.'), type: text(f, 'type'), documentType: optional(f, 'documentType'), documentNumber: optional(f, 'documentNumber'), email: optional(f, 'email'), phone: optional(f, 'phone')};
    const saved = client
      ? await api.patch<ClientView>('/clients/' + client.id, {...body, reason: text(f, 'reason'), version: client.version})
      : await api.post<ClientView>('/clients', body);
    onSaved(saved);
  }}>
    <Select label="Tipo" name="type" defaultValue={client?.type ?? 'person'}><option value="person">Persona</option><option value="company">Empresa</option></Select>
    <Field label="Nombre o razón social" name="name" required defaultValue={client?.name} maxLength={200} />
    <div className="form-grid">
      <Select label="Tipo de documento" name="documentType" defaultValue=""><option value="">Sin documento</option><option>DNI</option><option>RUC</option><option>CE</option><option>Pasaporte</option></Select>
      <Field label="Número de documento" name="documentNumber" maxLength={20} />
      <Field label="Correo" name="email" type="email" maxLength={200} />
      <Field label="Teléfono" name="phone" type="tel" maxLength={30} />
    </div>
    {client && <Reason />}
    <Note>Los clientes con casos se archivan, no se eliminan. El estudio decide quién ve cada cliente mediante sus casos y expedientes.</Note>
  </FormDialog>;
}

// ---------- Caso ----------
export function ProjectDialog({open, onClose, onSaved, project, clientId, kind}: { open: boolean; onClose: () => void; onSaved: (p: ProjectView) => void; project?: ProjectView; clientId?: string; kind?: 'personal' | 'business' }) {
  const {me} = useSession();
  const {staff, notice: staffNotice} = useStaff();
  const direction = isDirection(me?.user.role);
  const clients = useLoad(s => open && !project ? all<ClientLookup>('/clients/lookup', 20, s) : Promise.resolve([] as ClientLookup[]), [open, project]);
  const [selKind, setSelKind] = useState(project?.kind ?? kind ?? 'personal');
  const [newClient, setNewClient] = useState(false);
  useEffect(() => { if (open) { setSelKind(project?.kind ?? kind ?? 'personal'); setNewClient(false); } }, [open, project, kind]);
  const leads = staff.filter(s => practicing(s.role));
  const mine = practicing(me?.user.role) ? me?.user.id : '';
  const matterOptions = [...new Set([project?.matter, ...matters].filter(Boolean))] as string[];

  return <FormDialog title={project ? 'Editar caso' : 'Nuevo caso'} open={open} onClose={() => { setNewClient(false); onClose(); }} submitLabel={project ? 'Guardar cambios' : 'Crear caso'} onSubmit={async f => {
    const body: Record<string, unknown> = {name: text(f, 'name') || invalid('Indica el nombre del caso.'), kind: text(f, 'kind'), matter: optional(f, 'matter'), partnerId: optional(f, 'partnerId'), leadId: text(f, 'leadId') || invalid('Elige quién lleva el caso.')};
    if (body.kind === 'business') body.companyName = text(f, 'companyName') || invalid('Indica la empresa del caso empresarial.');
    if (project) { onSaved(await api.patch<ProjectView>('/projects/' + project.id, {...body, reason: optional(f, 'reason'), version: project.version})); return; }
    let cid = text(f, 'clientId');
    if (newClient || !cid) {
      const name = text(f, 'clientName') || invalid('Indica el cliente.');
      cid = (await api.post<ClientView>('/clients', {name, type: text(f, 'clientType')})).id;
    }
    onSaved(await api.post<ProjectView>('/projects', {...body, clientId: cid}));
  }}>
    <Field label="Nombre del caso" name="name" required defaultValue={project?.name} maxLength={200} />
    {!project && <>
      {!newClient && <Select label="Cliente" name="clientId" defaultValue={clientId ?? ''} required={!newClient}>
        {(clients.data ?? []).length === 0 && <option value="">{clients.loading ? 'Cargando clientes…' : 'Sin clientes habilitados'}</option>}
        {(clients.data ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>}
      {direction && !clientId && <button type="button" className="link-button" onClick={() => setNewClient(n => !n)}>{newClient ? 'Elegir un cliente existente' : '+ Registrar un cliente nuevo'}</button>}
      {newClient && <div className="sub-form"><Field label="Nombre o razón social del cliente" name="clientName" required maxLength={200} /><Select label="Tipo de cliente" name="clientType"><option value="person">Persona</option><option value="company">Empresa</option></Select></div>}
    </>}
    <div className="form-grid">
      <Select label="Tipo de caso" name="kind" value={selKind} onChange={e => setSelKind(e.target.value as 'personal' | 'business')}>{(['personal', 'business'] as const).map(k => <option key={k} value={k}>{kindLabel[k]}</option>)}</Select>
      <Select label="Materia" name="matter" defaultValue={project?.matter ?? ''}><option value="">Sin materia</option>{matterOptions.map(m => <option key={m}>{m}</option>)}</Select>
    </div>
    {selKind === 'business' && <Field label="Empresa" name="companyName" required defaultValue={project?.companyName} maxLength={200} />}
    {staffNotice}
    <Select label="Abogado líder (lleva el caso)" name="leadId" defaultValue={project?.leadId ?? mine} required><option value="">Elige</option>{staffOptions(leads, 'Sin personal que ejerza')}</Select>
    <details className="advanced" open={!!project && project.partnerId !== project.leadId}>
      <summary>Opciones avanzadas</summary>
      <Select label="Socio responsable (supervisa; opcional)" name="partnerId" defaultValue={project?.partnerId ?? ''}><option value="">{project ? 'Sin cambio' : 'Quien crea el caso'}</option>{staffOptions(leads, 'Sin personal')}</Select>
    </details>
    {project ? <Reason optional /> : <Note>Personal: asuntos propios del cliente (familia, patrimonio, trabajo). Empresarial: asuntos de una empresa del cliente. Quien lleva el caso ve y trabaja todos sus expedientes. El caso nace en borrador y gerencia lo activa tras revisar conflictos.</Note>}
  </FormDialog>;
}

// ---------- Expediente ----------
export function CaseDialog({open, onClose, onSaved, projectId}: { open: boolean; onClose: () => void; onSaved: (c: CaseView) => void; projectId?: string }) {
  const {me} = useSession();
  const {staff, notice: staffNotice} = useStaff();
  const projects = useLoad(s => open ? all<ProjectView>('/projects?status=active&sort=name', 20, s) : Promise.resolve([] as ProjectView[]), [open]);
  const lawyers = staff.filter(s => practicing(s.role)), support = staff;
  const [selProject, setSelProject] = useState(projectId ?? '');
  useEffect(() => { if (open) setSelProject(projectId ?? ''); }, [open, projectId]);
  const project = projects.data?.find(p => p.id === (selProject || projectId));
  return <FormDialog wide title="Nuevo expediente" open={open} onClose={onClose} submitLabel="Crear expediente" onSubmit={async f => {
    const body = {
      projectId: text(f, 'projectId') || invalid('Elige el caso. Solo se admiten casos activos.'), title: text(f, 'title') || invalid('Indica el título.'), type: text(f, 'type'),
      judicialNumber: optional(f, 'judicialNumber'), authority: optional(f, 'authority'), matter: optional(f, 'matter'), instance: optional(f, 'instance'), stage: optional(f, 'stage'),
      openedOn: text(f, 'openedOn') || invalid('Indica la fecha de apertura.'), responsibleId: text(f, 'responsibleId') || invalid('Elige el responsable legal.'),
      followupId: optional(f, 'followupId'), backupId: optional(f, 'backupId'), nextAction: optional(f, 'nextAction'),
    };
    if (body.followupId && body.followupId === body.backupId) invalid('Seguimiento y suplente deben ser personas distintas.');
    onSaved(await api.post<CaseView>('/cases', body));
  }}>
    <Select label="Caso" name="projectId" value={selProject || projectId || ''} onChange={e => setSelProject(e.target.value)} required>
      <option value="">{projects.loading ? 'Cargando casos activos…' : 'Elige un caso activo'}</option>
      {(projects.data ?? []).map(p => <option key={p.id} value={p.id}>{p.name} · {p.clientName}</option>)}
    </Select>
    {!projects.loading && (projects.data ?? []).length === 0 && <Note>No hay casos activos. Un caso en borrador debe pasar la revisión de conflictos antes de abrir expedientes.</Note>}
    <Field label="Título del expediente" name="title" required maxLength={200} />
    <div className="form-grid">
      <Select label="Tipo" name="type">{Object.entries(caseTypeLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      <Field label="Fecha de apertura" name="openedOn" type="date" required defaultValue={today()} />
      <Field label="Número judicial (opcional)" name="judicialNumber" maxLength={60} />
      <Field label="Órgano o autoridad" name="authority" maxLength={200} />
      <Select label="Materia" name="matter" key={project?.id} defaultValue={project?.matter ?? ''}><option value="">Sin materia</option>{matters.map(m => <option key={m}>{m}</option>)}</Select>
      <Field label="Instancia" name="instance" maxLength={60} />
      <Field label="Etapa" name="stage" maxLength={100} />
      <Field label="Próxima acción" name="nextAction" maxLength={200} />
    </div>
    <h3 className="form-section">Equipo inicial</h3>
    {staffNotice}
    <div className="form-grid three">
      <Select label="Responsable legal" name="responsibleId" key={project?.id} defaultValue={practicing(me?.user.role) ? me?.user.id : (project?.leadId ?? '')} required><option value="">Elige</option>{staffOptions(lawyers, 'Sin personal que ejerza')}</Select>
      <Select label="Seguimiento (opcional)" name="followupId" defaultValue=""><option value="">Sin asignar</option>{staffOptions(support, 'Sin personal')}</Select>
      <Select label="Suplente (opcional)" name="backupId" defaultValue=""><option value="">Sin asignar</option>{staffOptions(support, 'Sin personal')}</Select>
    </div>
    <Note>Basta con el responsable; seguimiento y suplente son opcionales. El equipo y quien lleva el caso trabajan el expediente sin economía ni gestión de accesos. Quien lo crea también queda con acceso. Nadie más lo ve salvo gerencia.</Note>
  </FormDialog>;
}
