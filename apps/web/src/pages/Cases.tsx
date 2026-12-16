import {useState} from 'react';
import {Link, useNavigate, useParams, useSearchParams} from 'react-router-dom';
import {ApiError, all, api, qs} from '../api/client';
import type {Action, AssignmentView, CaseStatus, CaseView, DeadlineView, GrantView, ProjectView, TaskView} from '../api/types';
import {useSession} from '../auth/session';
import {CaseDialog} from '../forms';
import {actionLabel, caseStatusLabel, caseTypeLabel, fmtDate, functionLabel, isDirection, maxActions, matters, practicing, roleLabel, today} from '../labels';
import {Async, Button, Card, Empty, Field, FormDialog, Note, Page, Pager, Reason, Tag, invalid, useLoad, useToast, Select} from '../ui';
import {CaseStatusTag, KindTag} from './Clients';
import {ProjectLink} from './Projects';
import {ActivitiesTab, DeadlinesTab, HearingsTab, HistoryTab, TasksTab} from './Work';
import {DocumentsTab} from './Documents';
import {FinanceTab} from './Finance';
import {QuickButton} from '../QuickView';
import {JudicialCard} from './Judicial';

const PER_PAGE = 25;
const nextStatus: Record<CaseStatus, CaseStatus[]> = {draft: ['open'], open: ['in_progress', 'suspended', 'closed'], in_progress: ['suspended', 'closed'], suspended: ['in_progress', 'closed'], closed: ['in_progress']};

export function CasesPage() {
  const {me, staff, staffName} = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const f = {q: params.get('q') ?? '', status: params.get('status') ?? '', projectId: params.get('projectId') ?? '', lawyerId: params.get('lawyerId') ?? ''};
  const page = Math.max(1, Number(params.get('page') || 1));
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); p.delete('page'); setParams(p, {replace: true}); };
  const [q, setQ] = useState(f.q);
  const projects = useLoad(s => all<ProjectView>('/projects?sort=name', 20, s), []);
  const data = useLoad(s => all<CaseView>('/cases' + qs(f), 20, s), [f.q, f.status, f.projectId, f.lawyerId]);
  const [creating, setCreating] = useState(false);
  const canCreate = isDirection(me?.user.role) || me?.user.role === 'lawyer';
  const active = Object.values(f).filter(Boolean).length;
  const projectOf = (id: string) => projects.data?.find(p => p.id === id);

  return <Page eyebrow="CARTERA" title="Expedientes" description={isDirection(me?.user.role) ? 'Todos los expedientes del estudio.' : 'Expedientes en los que tienes acceso vigente.'}
    actions={canCreate && <Button onClick={() => setCreating(true)}>Nuevo expediente</Button>}>
    <section className="project-controls" aria-label="Buscar y filtrar expedientes">
      <form className="filters-grid" role="search" onSubmit={e => { e.preventDefault(); set('q', q.trim()); }}>
        <label className="grow">Buscar<input type="search" value={q} onChange={e => setQ(e.target.value)} onBlur={() => q.trim() !== f.q && set('q', q.trim())} placeholder="Código o título…" /></label>
        <Select label="Estado" value={f.status} onChange={e => set('status', e.target.value)}><option value="">Todos</option>{Object.entries(caseStatusLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select label="Caso" value={f.projectId} onChange={e => set('projectId', e.target.value)}><option value="">Todos</option>{(projects.data ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Select label="Responsable" value={f.lawyerId} onChange={e => set('lawyerId', e.target.value)}><option value="">Todos</option>{staff.filter(s => practicing(s.role)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      </form>
      {active > 0 && <div className="project-active-filters"><button className="filter-clear" onClick={() => { setQ(''); setParams({}, {replace: true}); }}>Limpiar filtros ({active})</button></div>}
    </section>
    <section className="card project-list" aria-label="Lista de expedientes">
      <div className="project-list-heading"><div><h2>Listado de expedientes</h2><span role="status">{data.data ? `${data.data.length} expediente(s)` : ''}</span></div></div>
      <Async state={data} loadingText="Cargando expedientes…">{items => {
        const pages = Math.max(1, Math.ceil(items.length / PER_PAGE)), p = Math.min(page, pages), rows = items.slice((p - 1) * PER_PAGE, p * PER_PAGE);
        return rows.length ? <>
          <table className="project-table"><thead><tr><th scope="col">Expediente</th><th scope="col">Caso</th><th scope="col">Cliente</th><th scope="col">Responsable</th><th scope="col">Estado</th><th scope="col"><span className="sr-only">Acción</span></th></tr></thead>
            <tbody>{rows.map(c => { const pr = projectOf(c.projectId); return <tr key={c.id}>
              <td data-label="Expediente"><Link to={'/expedientes/' + c.id}><b>{c.title}</b></Link><small>{c.code}{c.type ? ' · ' + (caseTypeLabel[c.type] ?? c.type) : ''}{c.stage ? ' · ' + c.stage : ''}</small></td>
              <td data-label="Caso"><ProjectLink p={pr} />{pr && <small>{pr.kind === 'business' ? 'Empresarial' : 'Personal'}</small>}</td>
              <td data-label="Cliente">{pr ? <Link to={'/clientes/' + pr.clientId}>{pr.clientName}</Link> : '—'}</td>
              <td data-label="Responsable">{staffName(c.responsibleId)}</td>
              <td data-label="Estado"><CaseStatusTag status={c.status} /></td>
              <td data-label="Acción"><div className="row-actions"><QuickButton caseId={c.id} ids={items.map(x => x.id)} label={c.title} /><Button secondary label={'Abrir expediente ' + c.title} onClick={() => navigate('/expedientes/' + c.id)}>Abrir →</Button></div></td>
            </tr>; })}</tbody></table>
          <Pager page={p} pages={pages} total={items.length} unit="expedientes · 25 por página" onPage={n => { const q2 = new URLSearchParams(params); q2.set('page', String(n)); setParams(q2); }} />
        </> : <Empty title={active ? 'No hay expedientes que coincidan' : 'Aún no hay expedientes'}>{active ? 'Prueba otros filtros o límpialos.' : canCreate ? 'Crea uno desde un caso activo.' : 'Verás aquí los expedientes que te asignen.'}</Empty>;
      }}</Async>
    </section>
    <CaseDialog open={creating} onClose={() => setCreating(false)} onSaved={c => { toast(`Expediente ${c.code} creado`); navigate('/expedientes/' + c.id); }} />
  </Page>;
}

type Tab = 'ficha' | 'actuaciones' | 'documentos' | 'tareas' | 'plazos' | 'audiencias' | 'historial' | 'finanzas' | 'equipo';
const tabs: [Tab, string][] = [['ficha', 'Resumen'], ['actuaciones', 'Actuaciones'], ['documentos', 'Documentos'], ['tareas', 'Tareas'], ['plazos', 'Plazos'], ['audiencias', 'Audiencias'], ['historial', 'Historial'], ['finanzas', 'Honorarios y gastos'], ['equipo', 'Equipo y permisos']];

export function CaseDetailPage() {
  const {id = ''} = useParams();
  const {me, staffName} = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'ficha';
  const setTab = (t: Tab) => setParams(t === 'ficha' ? {} : {tab: t}, {replace: true});
  const [dialog, setDialog] = useState<'' | 'edit' | 'status' | 'grant' | 'transfer' | {revoke: GrantView}>('');
  const data = useLoad(async s => {
    const c = await api.get<CaseView>('/cases/' + id, s);
    const project = await api.get<ProjectView>('/projects/' + c.projectId, s).catch(() => undefined);
    return {c, project};
  }, [id]);
  const team = useLoad(async s => {
    const assignments = await all<AssignmentView>(`/cases/${id}/assignments`, 20, s);
    // Ver permisos exige «gestionar accesos»; sin él se muestran solo las funciones del equipo.
    const grants = await all<GrantView>(`/cases/${id}/grants`, 20, s).catch(e => { if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return null; throw e; });
    return {assignments, grants};
  }, [id, tab === 'equipo']);
  const reloadAll = () => { data.reload(); team.reload(); };

  return <Async state={data} loadingText="Cargando expediente…">{({c, project}) => {
    const current = (team.data?.assignments ?? []).filter(a => !a.validUntil || new Date(a.validUntil) > new Date());
    const canManage = isDirection(me?.user.role) || team.data?.grants != null;
    return <Page eyebrow={'EXPEDIENTE ' + (c.type ? (caseTypeLabel[c.type] ?? c.type).toUpperCase() : '')} title={c.title}
      description={<>{c.code}{project && <> · <Link to={'/casos/' + project.id}>{project.name}</Link> · <Link to={'/clientes/' + project.clientId}>{project.clientName}</Link></>}</>}
      actions={<><Button secondary onClick={() => setDialog('edit')}>Editar</Button><Button secondary onClick={() => setDialog('status')}>Cambiar estado</Button><Button secondary onClick={() => navigate('/expedientes')}>← Expedientes</Button></>}>
      <div className="tabs" role="tablist" aria-label="Secciones del expediente">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'ficha' && <>
        <Card title="Ficha del expediente"><div className="meta-grid">
          <div><small>Estado</small><CaseStatusTag status={c.status} /></div>
          <div><small>Tipo</small>{c.type ? caseTypeLabel[c.type] ?? c.type : '—'}</div>
          <div><small>Etapa</small>{c.stage || '—'}</div>
          <div><small>Próxima acción</small>{c.nextAction || '—'}</div>
          <div><small>Caso</small>{project ? <><Link to={'/casos/' + project.id}>{project.name}</Link> <KindTag kind={project.kind} /></> : '—'}</div>
          <div><small>Cliente</small>{project ? <Link to={'/clientes/' + project.clientId}>{project.clientName}</Link> : '—'}</div>
          <div><small>Responsable legal</small>{staffName(c.responsibleId)}</div>
          <div><small>Seguimiento</small>{staffName(c.followupId)}</div>
          <div><small>Suplente</small>{staffName(c.backupId)}</div>
          <div><small>Código</small>{c.code}</div>
          <div><small>Ubicación del físico</small>{c.physicalLocation || 'Sin registrar'}</div>
          {c.judicialNumber && <div><small>N.° de expediente judicial</small>{c.judicialNumber}</div>}
          {c.authority && <div><small>Órgano jurisdiccional</small>{c.authority}</div>}
        </div></Card>
        {c.type === 'judicial' && <JudicialCard c={c} onSaved={data.reload} />}
      </>}
      {tab === 'actuaciones' && <ActivitiesTab caseId={c.id} />}
      {tab === 'documentos' && <DocumentsTab caseId={c.id} />}
      {tab === 'tareas' && <TasksTab caseId={c.id} />}
      {tab === 'plazos' && <DeadlinesTab caseId={c.id} />}
      {tab === 'audiencias' && <HearingsTab caseId={c.id} />}
      {tab === 'historial' && <HistoryTab caseId={c.id} />}
      {tab === 'finanzas' && <FinanceTab caseId={c.id} projectId={c.projectId} />}
      {tab === 'equipo' && <Async state={team} loadingText="Cargando equipo…">{({grants}) => <>
        <Card title="Equipo vigente" action={canManage && <Button secondary onClick={() => setDialog('transfer')}>Transferir responsable</Button>}>
          {current.length ? current.map(a => <div className="list-item" key={a.id}><div className="grow"><b>{staffName(a.userId)}</b><small>{functionLabel[a.function] ?? a.function} · desde {fmtDate(a.validFrom)}{a.validUntil ? ' hasta ' + fmtDate(a.validUntil) : ''}</small></div></div>) : <Note>Sin asignaciones vigentes.</Note>}
          {project && <div className="list-item lead-item"><div className="grow"><b>{project.leadName}</b><small>Abogado líder del caso · trabaja todos sus expedientes sin economía ni gestión de accesos. Para quitarle el acceso, cambia el líder en el caso.</small></div></div>}
        </Card>
        {grants ? <Card title="Permisos individuales" action={<Button onClick={() => setDialog('grant')}>Dar acceso</Button>}>
          {grants.length ? grants.map(g => <div className="list-item" key={g.id}><div className="grow"><b>{staffName(g.userId)}</b>
            <div className="tags">{g.effectiveActions.map(a => <Tag key={a} tone={a === 'economic' || a === 'manage_access' ? 'gold' : ''}>{actionLabel[a]}</Tag>)}</div>
            <small>Vigente desde {fmtDate(g.validFrom)}{g.validUntil ? ' hasta ' + fmtDate(g.validUntil) : ' · sin vencimiento'}</small></div>
            {g.userId !== me?.user.id && <Button secondary onClick={() => setDialog({revoke: g})}>Retirar acceso</Button>}</div>) : <Note>Sin permisos vigentes.</Note>}
        </Card> : <Note>Solo quien gestiona accesos del expediente ve y cambia los permisos individuales.</Note>}
      </>}</Async>}

      <FormDialog title="Editar expediente" open={dialog === 'edit'} onClose={() => setDialog('')} onSubmit={async f => {
        const body = {title: String(f.get('title')).trim() || invalid('Indica el título.'), matter: String(f.get('matter')) || undefined, stage: String(f.get('stage')).trim(), nextAction: String(f.get('nextAction')).trim(), physicalLocation: String(f.get('physicalLocation')).trim(), reason: String(f.get('reason')).trim(), version: c.version};
        await api.patch('/cases/' + c.id, body); toast('Expediente actualizado'); data.reload();
      }}>
        <Field label="Título" name="title" required defaultValue={c.title} maxLength={200} />
        <div className="form-grid">
          <Field label="Etapa" name="stage" defaultValue={c.stage} maxLength={100} />
          <Select label="Materia" name="matter" defaultValue=""><option value="">Sin cambios</option>{matters.map(m => <option key={m}>{m}</option>)}</Select>
        </div>
        <Field label="Próxima acción" name="nextAction" defaultValue={c.nextAction} maxLength={200} />
        <Field label="Ubicación del físico" name="physicalLocation" defaultValue={c.physicalLocation} maxLength={200} hint="Dónde está el expediente en papel. Por ejemplo: Archivo 2, estante B, caja 14." />
        <Reason />
      </FormDialog>

      <FormDialog title="Cambiar estado" open={dialog === 'status'} onClose={() => setDialog('')} onSubmit={async f => {
        await api.post(`/cases/${c.id}/transitions`, {status: f.get('status'), archived: f.get('archived') === 'on' || undefined, reason: String(f.get('reason')).trim(), version: c.version});
        toast('Estado actualizado'); reloadAll();
      }}>
        <p>Estado actual: <CaseStatusTag status={c.status} /></p>
        <Select label="Nuevo estado" name="status">{nextStatus[c.status].map(s => <option key={s} value={s}>{caseStatusLabel[s]}</option>)}</Select>
        <label className="check"><input type="checkbox" name="archived" />Archivar (solo al cerrar)</label>
        <Reason />
        <Note>Para cerrar no pueden quedar tareas ni plazos pendientes. Reabrir un expediente cerrado lo decide gerencia.</Note>
      </FormDialog>

      <GrantDialog open={dialog === 'grant'} caseView={c} onClose={() => setDialog('')} onSaved={() => { toast('Acceso otorgado'); reloadAll(); }} />
      <FormDialog title={'Retirar acceso · ' + (typeof dialog === 'object' ? staffName(dialog.revoke.userId) : '')} open={typeof dialog === 'object'} onClose={() => setDialog('')} submitLabel="Retirar acceso" onSubmit={async f => {
        if (typeof dialog !== 'object') return;
        await api.post(`/grants/${dialog.revoke.id}/revoke`, {reason: String(f.get('reason')).trim(), version: dialog.revoke.version}); toast('Acceso retirado'); reloadAll();
      }}>
        <Note>La persona deja de ver el expediente de inmediato. Se conserva el historial de lo que hizo.</Note>
        <Reason />
      </FormDialog>
      <TransferDialog open={dialog === 'transfer'} caseView={c} onClose={() => setDialog('')} onSaved={() => { toast('Responsable transferido'); reloadAll(); }} />
    </Page>;
  }}</Async>;

}

function GrantDialog({open, caseView, onClose, onSaved}: { open: boolean; caseView: CaseView; onClose: () => void; onSaved: () => void }) {
  const {me, staff} = useSession();
  const [userId, setUserId] = useState('');
  const person = staff.find(s => s.id === userId);
  const allowed: Action[] = person ? maxActions[person.role] : [];
  return <FormDialog wide title="Dar acceso al expediente" open={open} onClose={() => { setUserId(''); onClose(); }} submitLabel="Dar acceso" onSubmit={async f => {
    const actions = f.getAll('actions').map(String);
    if (!userId) invalid('Elige a la persona.');
    if (!actions.length) invalid('Marca al menos una acción.');
    const from = String(f.get('validFrom')), until = String(f.get('validUntil'));
    await api.post(`/cases/${caseView.id}/grants`, {userId, actions, validFrom: new Date(from + 'T00:00:00-05:00').toISOString(), validUntil: until ? new Date(until + 'T23:59:59-05:00').toISOString() : undefined, reason: String(f.get('reason')).trim(), version: caseView.version});
    onSaved();
  }}>
    <Select label="Persona" value={userId} onChange={e => setUserId(e.target.value)} required><option value="">Elige</option>{staff.filter(s => s.id !== me?.user.id).map(s => <option key={s.id} value={s.id}>{s.name} · {roleLabel[s.role]}</option>)}</Select>
    {person && <fieldset className="actions-grid"><legend>Acciones permitidas para {roleLabel[person.role].toLowerCase()}</legend>
      {allowed.map(a => <label key={a} className="check"><input type="checkbox" name="actions" value={a} defaultChecked={a === 'read' || a === 'download'} />{actionLabel[a]}</label>)}</fieldset>}
    <div className="form-grid">
      <Field label="Desde" name="validFrom" type="date" required defaultValue={today()} />
      <Field label="Hasta (opcional)" name="validUntil" type="date" />
    </div>
    <Reason />
    <Note>Si la persona ya tenía acceso, este lo reemplaza. Economía y gestión de accesos conviene darlos solo a gerencia.</Note>
  </FormDialog>;
}

function TransferDialog({open, caseView, onClose, onSaved}: { open: boolean; caseView: CaseView; onClose: () => void; onSaved: () => void }) {
  const {staff, staffName} = useSession();
  const pending = useLoad(async s => {
    if (!open) return {tasks: [] as TaskView[], deadlines: [] as DeadlineView[]};
    const [tasks, deadlines] = await Promise.all([all<TaskView>(`/cases/${caseView.id}/tasks`, 20, s).catch(() => [] as TaskView[]), all<DeadlineView>(`/cases/${caseView.id}/deadlines`, 20, s).catch(() => [] as DeadlineView[])]);
    return {tasks: tasks.filter(t => t.status === 'pending' || t.status === 'in_progress'), deadlines: deadlines.filter(d => ['pending_verification', 'active', 'overdue_unfiled'].includes(d.status))};
  }, [open, caseView.id]);
  const lawyers = staff.filter(s => practicing(s.role) && s.id !== caseView.responsibleId), support = staff;
  return <FormDialog wide title="Transferir responsable" open={open} onClose={onClose} submitLabel="Transferir" onSubmit={async f => {
    const newResponsibleId = String(f.get('newResponsibleId')) || invalid('Elige al nuevo responsable.');
    const followupId = String(f.get('followupId') ?? '') || undefined, backupId = String(f.get('backupId') ?? '') || undefined;
    if (followupId && followupId === backupId) invalid('Seguimiento y suplente deben ser personas distintas.');
    const items = [...(pending.data?.tasks ?? []), ...(pending.data?.deadlines ?? [])];
    await api.post(`/cases/${caseView.id}/transfers`, {newResponsibleId, followupId, backupId, retainPriorAsCollaborator: f.get('retain') === 'on',
      pendingAssignments: items.map(x => ({resourceId: x.id, assigneeId: newResponsibleId})), reason: String(f.get('reason')).trim(), version: caseView.version});
    onSaved();
  }}>
    <p>Responsable actual: <b>{staffName(caseView.responsibleId)}</b></p>
    <div className="form-grid three">
      <Select label="Nuevo responsable" name="newResponsibleId" required defaultValue=""><option value="">Elige</option>{lawyers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      <Select label="Seguimiento (opcional)" name="followupId" defaultValue={caseView.followupId ?? ''}><option value="">Sin asignar</option>{support.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      <Select label="Suplente (opcional)" name="backupId" defaultValue={caseView.backupId ?? ''}><option value="">Sin asignar</option>{support.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
    </div>
    <label className="check"><input type="checkbox" name="retain" />El responsable anterior sigue como colaborador (sin publicar).</label>
    {pending.loading ? <p className="muted">Revisando pendientes…</p> : (pending.data && (pending.data.tasks.length + pending.data.deadlines.length) > 0)
      ? <Note>Pasan al nuevo responsable: {pending.data.tasks.length} tarea(s) y {pending.data.deadlines.length} plazo(s) pendientes.</Note>
      : <Note>No hay tareas ni plazos pendientes que reasignar.</Note>}
    <Reason />
  </FormDialog>;
}

