import {useState} from 'react';
import {Link, useNavigate, useParams, useSearchParams} from 'react-router-dom';
import {all, api, qs} from '../api/client';
import type {CaseView, ProjectPage, ProjectView} from '../api/types';
import {useSession} from '../auth/session';
import {CaseDialog, ProjectDialog} from '../forms';
import {QuickButton} from '../QuickView';
import {isDirection, kindLabel, projectStatusLabel} from '../labels';
import {Async, Button, Card, Empty, FormDialog, Note, Page, Pager, Reason, Tag, invalid, useLoad, useToast, Select} from '../ui';
import {CaseStatusTag, KindTag, ProjectStatusTag} from './Clients';

const PER_PAGE = 25;

export function ProjectsPage() {
  const {me} = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const f = {q: params.get('q') ?? '', kind: params.get('kind') ?? '', status: params.get('status') ?? '', clientId: params.get('clientId') ?? '', leadId: params.get('leadId') ?? '', sort: params.get('sort') ?? 'name'};
  const page = Math.max(1, Number(params.get('page') || 1));
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); p.delete('page'); setParams(p, {replace: true}); };
  const [q, setQ] = useState(f.q);
  const data = useLoad(async s => {
    const first = await api.get<ProjectPage>('/projects' + qs({...f, limit: '100'}), s);
    const rest = first.nextCursor ? await all<ProjectView>('/projects' + qs(f), 20, s) : first.items;
    return {items: rest, filters: first.allowedFilters, total: first.totalAuthorized};
  }, [f.q, f.kind, f.status, f.clientId, f.leadId, f.sort]);
  const [creating, setCreating] = useState(false);
  const [activating, setActivating] = useState<ProjectView | null>(null);
  const canCreate = isDirection(me?.user.role) || me?.user.role === 'lawyer';
  const active = (['kind', 'status', 'clientId', 'leadId'] as const).filter(k => f[k]).length + (f.q ? 1 : 0);

  return <Page eyebrow="CARTERA" title="Casos" description="Un caso es un encargo del cliente, personal o empresarial, que agrupa uno o más expedientes."
    actions={canCreate && <Button onClick={() => setCreating(true)}>Nuevo caso</Button>}>
    <section className="project-controls" aria-label="Buscar y filtrar casos">
      <form className="filters-grid" role="search" onSubmit={e => { e.preventDefault(); set('q', q.trim()); }}>
        <label className="grow">Buscar<input type="search" value={q} onChange={e => setQ(e.target.value)} onBlur={() => q.trim() !== f.q && set('q', q.trim())} placeholder="Nombre, código, cliente, empresa o materia…" /></label>
        <Select label="Tipo" value={f.kind} onChange={e => set('kind', e.target.value)}><option value="">Todos</option>{Object.entries(kindLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select label="Estado" value={f.status} onChange={e => set('status', e.target.value)}><option value="">Todos</option>{Object.entries(projectStatusLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select label="Cliente" value={f.clientId} onChange={e => set('clientId', e.target.value)}><option value="">Todos</option>{(data.data?.filters.clients ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Select label="Abogado líder" value={f.leadId} onChange={e => set('leadId', e.target.value)}><option value="">Todos</option>{(data.data?.filters.leads ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
      </form>
      {active > 0 && <div className="project-active-filters"><button className="filter-clear" onClick={() => { setQ(''); setParams({}, {replace: true}); }}>Limpiar filtros ({active})</button></div>}
    </section>
    <section className="card project-list" aria-label="Lista de casos">
      <div className="project-list-heading"><div><h2>Listado de casos</h2><span role="status">{data.data ? `${data.data.items.length} de ${data.data.total} caso(s)` : ''}</span></div>
        <Select label="Ordenar por" className="project-order" value={f.sort} onChange={e => set('sort', e.target.value)}><option value="name">Nombre</option><option value="code">Código</option><option value="status">Estado</option></Select></div>
      <Async state={data} loadingText="Cargando casos…">{({items}) => {
        const pages = Math.max(1, Math.ceil(items.length / PER_PAGE)), p = Math.min(page, pages), rows = items.slice((p - 1) * PER_PAGE, p * PER_PAGE);
        return rows.length ? <>
          <table className="project-table"><thead><tr><th scope="col">Caso</th><th scope="col">Tipo</th><th scope="col">Cliente</th><th scope="col">Abogado líder</th><th scope="col">Estado</th><th scope="col"><span className="sr-only">Acción</span></th></tr></thead>
            <tbody>{rows.map(x => <tr key={x.id}>
              <td data-label="Caso"><Link to={'/casos/' + x.id}><b>{x.name}</b></Link><small>{x.code}{x.matter ? ' · ' + x.matter : ''}</small></td>
              <td data-label="Tipo"><KindTag kind={x.kind} />{x.companyName && <small>{x.companyName}</small>}</td>
              <td data-label="Cliente">{isDirection(me?.user.role) || me?.user.role !== 'client' ? <Link to={'/clientes/' + x.clientId}>{x.clientName}</Link> : x.clientName}</td>
              <td data-label="Abogado líder">{x.leadName}</td>
              <td data-label="Estado"><ProjectStatusTag status={x.status} /></td>
              <td data-label="Acción"><div className="actions">{isDirection(me?.user.role) && x.status === 'draft' && <Button label={'Activar caso ' + x.name} onClick={() => setActivating(x)}>Activar</Button>}<Button secondary label={'Abrir caso ' + x.name} onClick={() => navigate('/casos/' + x.id)}>Abrir →</Button></div></td>
            </tr>)}</tbody></table>
          <Pager page={p} pages={pages} total={items.length} unit="casos · 25 por página" onPage={n => { const q2 = new URLSearchParams(params); q2.set('page', String(n)); setParams(q2); }} />
        </> : <Empty title={active ? 'No hay casos que coincidan' : 'Aún no hay casos'}>{active ? 'Prueba otros filtros o límpialos.' : canCreate ? 'Crea el primero con «Nuevo caso».' : 'Verás aquí los casos de tus expedientes asignados.'}</Empty>;
      }}</Async>
    </section>
    {activating && <ActivateDialog project={activating} open onClose={() => setActivating(null)} onDone={() => { toast(`Caso ${activating.name} activado`); setActivating(null); data.reload(); }} />}
    <ProjectDialog open={creating} onClose={() => setCreating(false)} onSaved={x => { toast(`Caso ${x.code} creado en borrador`); navigate('/casos/' + x.id); }} />
  </Page>;
}

const statusHelp: Record<ProjectView['status'], string> = {
  draft: 'falta la revisión de conflictos de intereses. Todavía no admite expedientes.',
  active: 'el estudio trabaja el caso y puede abrir expedientes.',
  suspended: 'el caso está en pausa; se conserva todo y se reactiva con «Cambiar estado».',
  closed: 'el encargo terminó. Gerencia puede reactivarlo con «Cambiar estado».',
};

/** Revisión de conflictos y activación en un paso: basta confirmar la revisión; el detalle solo es obligatorio si hubo coincidencia. */
export function ActivateDialog({project, open, onClose, onDone}: { project: ProjectView; open: boolean; onClose: () => void; onDone: () => void }) {
  return <FormDialog title={'Activar «' + project.name + '»'} open={open} onClose={onClose} submitLabel="Activar caso" onSubmit={async f => {
    const result = String(f.get('result')), reason = String(f.get('reason') ?? '').trim();
    if (result === 'resolved' && reason.length < 5) invalid('Explica cómo se resolvió la coincidencia.');
    await api.post(`/projects/${project.id}/conflict-reviews`, {result, reason: reason || undefined, version: project.version});
    const fresh = await api.get<ProjectView>('/projects/' + project.id);
    await api.patch('/projects/' + project.id, {status: 'active', version: fresh.version});
    onDone();
  }}>
    <Select label="Resultado de la revisión de conflictos" name="result"><option value="clear">Sin coincidencias</option><option value="resolved">Hubo coincidencia y se resolvió</option></Select>
    <Reason label="Detalle (obligatorio solo si hubo coincidencia)" optional />
    <label className="check"><input type="checkbox" required />Revisé que el estudio no represente a la contraparte ni tenga otro conflicto con este cliente.</label>
  </FormDialog>;
}

export function ProjectDetailPage() {
  const {id = ''} = useParams();
  const {me, staffName} = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const data = useLoad(s => Promise.all([api.get<ProjectView>('/projects/' + id, s), all<CaseView>(`/projects/${id}/cases`, 20, s)]).then(([project, cases]) => ({project, cases})), [id]);
  const [dialog, setDialog] = useState<'' | 'edit' | 'activate' | 'status' | 'case'>('');
  const direction = isDirection(me?.user.role);

  return <Async state={data} loadingText="Cargando caso…">{({project: p, cases}) => {
    const canEdit = direction || me?.user.id === p.leadId;
    return <Page eyebrow={'CASO ' + kindLabel[p.kind].toUpperCase()} title={p.name} description={<>{p.code} · <Link to={'/clientes/' + p.clientId}>{p.clientName}</Link></>}
      actions={<>
        {direction && p.status === 'draft' && <Button onClick={() => setDialog('activate')}>Revisar conflictos y activar</Button>}
        {canEdit && <Button secondary onClick={() => setDialog('edit')}>Editar caso</Button>}
        {direction && p.status !== 'draft' && <Button secondary onClick={() => setDialog('status')}>Cambiar estado</Button>}
        <Button secondary onClick={() => navigate('/casos')}>← Casos</Button></>}>
      <Note><b>{projectStatusLabel[p.status]}:</b> {statusHelp[p.status]}{direction && p.status === 'draft' ? ' Usa «Revisar conflictos y activar».' : ''}{!direction ? ' Los cambios de estado los hace gerencia.' : ''}</Note>
      <Card title="Ficha del caso"><div className="meta-grid">
        <div><small>Cliente</small><Link to={'/clientes/' + p.clientId}>{p.clientName}</Link></div>
        <div><small>Tipo de caso</small><KindTag kind={p.kind} />{p.companyName && <small className="fee-sub">{p.companyName}</small>}</div>
        <div><small>Materia</small>{p.matter || 'Sin materia'}</div>
        <div><small>Estado</small><ProjectStatusTag status={p.status} /></div>
        <div><small>Abogado líder</small>{p.leadName}</div>
        <div><small>Socio responsable</small>{staffName(p.partnerId)}</div>
      </div></Card>
      <Card title={<>Expedientes del caso <small className="cost-count">{cases.length}</small></>} action={p.status === 'active' && (direction || me?.user.role === 'lawyer') && <Button onClick={() => setDialog('case')}>Nuevo expediente</Button>}>
        {cases.length ? cases.map(c => <div className="list-item" key={c.id}><div className="grow"><Link to={'/expedientes/' + c.id}><b>{c.code} · {c.title}</b></Link><small>{[c.type && (c.type === 'judicial' ? 'Judicial' : 'Extrajudicial'), c.stage, c.nextAction && 'Próximo: ' + c.nextAction, c.responsibleId && 'Responsable: ' + staffName(c.responsibleId)].filter(Boolean).join(' · ')}</small></div><CaseStatusTag status={c.status} /><QuickButton caseId={c.id} ids={cases.map(x => x.id)} label={c.title} /></div>)
          : <Note>{direction ? 'Este caso aún no tiene expedientes.' : 'No tienes expedientes asignados en este caso.'}</Note>}
      </Card>
      <ProjectDialog open={dialog === 'edit'} project={p} onClose={() => setDialog('')} onSaved={() => { toast('Caso actualizado'); data.reload(); }} />
      <CaseDialog open={dialog === 'case'} projectId={p.id} onClose={() => setDialog('')} onSaved={c => { toast(`Expediente ${c.code} creado`); navigate('/expedientes/' + c.id); }} />
      <ActivateDialog project={p} open={dialog === 'activate'} onClose={() => setDialog('')} onDone={() => { toast('Caso activado'); data.reload(); }} />
      <FormDialog title="Cambiar estado del caso" open={dialog === 'status'} onClose={() => setDialog('')} onSubmit={async f => {
        const reason = String(f.get('reason') ?? '').trim() || undefined;
        await api.patch('/projects/' + p.id, {status: f.get('status'), reason, version: p.version}); toast('Estado actualizado'); data.reload();
      }}>
        <Select label="Nuevo estado" name="status" defaultValue={p.status}>{(['active', 'suspended', 'closed'] as const).map(s => <option key={s} value={s}>{projectStatusLabel[s]}</option>)}</Select>
        <Reason optional />
        <Note>Activo: se trabaja con normalidad. Suspendido: en pausa, se conserva todo. Cerrado: encargo terminado; requiere todos sus expedientes cerrados.</Note>
      </FormDialog>
    </Page>;
  }}</Async>;
}

export const ProjectLink = ({p}: { p?: ProjectView }) => p ? <Link to={'/casos/' + p.id}>{p.name}</Link> : <Tag tone="gold">Caso no visible</Tag>;
