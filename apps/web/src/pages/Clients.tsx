import {ClientPortalCard} from './Admin';
import {useState} from 'react';
import {Link, useNavigate, useParams} from 'react-router-dom';
import {all} from '../api/client';
import type {CaseView, ClientView, ProjectView} from '../api/types';
import {useSession} from '../auth/session';
import {ClientDialog, ProjectDialog} from '../forms';
import {caseStatusLabel, clientTypeLabel, isDirection, kindLabel, projectStatusLabel} from '../labels';
import {Async, Button, Card, Empty, Note, Page, Tag, useLoad, useToast} from '../ui';
import {QuickButton} from '../QuickView';

const loadPortfolio = (s: AbortSignal) => Promise.all([all<ClientView>('/clients', 20, s), all<ProjectView>('/projects?sort=name', 20, s), all<CaseView>('/cases', 20, s)])
  .then(([clients, projects, cases]) => ({clients, projects, cases}));

export const KindTag = ({kind}: { kind: ProjectView['kind'] }) => <Tag tone={kind === 'business' ? 'blue' : ''}>{kindLabel[kind]}</Tag>;
export const ProjectStatusTag = ({status}: { status: ProjectView['status'] }) => <Tag tone={status === 'draft' ? 'gold' : status === 'closed' || status === 'suspended' ? 'red' : ''}>{projectStatusLabel[status]}</Tag>;
export const CaseStatusTag = ({status}: { status: CaseView['status'] }) => <Tag tone={status === 'draft' ? 'gold' : status === 'closed' || status === 'suspended' ? 'red' : ''}>{caseStatusLabel[status]}</Tag>;

function ProjectTree({projects, cases}: { projects: ProjectView[]; cases: CaseView[] }) {
  if (!projects.length) return <p className="muted">Sin casos en tu ámbito.</p>;
  return <ul className="tree">{projects.map(p => <li key={p.id}>
    <div className="tree-row"><Link to={'/casos/' + p.id}><b>{p.name}</b></Link><KindTag kind={p.kind} />{p.companyName && <small>{p.companyName}</small>}<ProjectStatusTag status={p.status} /></div>
    {cases.filter(c => c.projectId === p.id).length > 0 && <ul>{cases.filter(c => c.projectId === p.id).map(c => <li key={c.id} className="tree-row leaf"><Link to={'/expedientes/' + c.id}>{c.code} · {c.title}</Link><CaseStatusTag status={c.status} /><QuickButton caseId={c.id} ids={cases.filter(x => projects.some(pp => pp.id === x.projectId)).map(x => x.id)} label={c.title} /></li>)}</ul>}
  </li>)}</ul>;
}

export function ClientsPage() {
  const {me} = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const data = useLoad(loadPortfolio, []);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const direction = isDirection(me?.user.role);

  return <Page eyebrow="CARTERA" title="Clientes" description={direction ? 'Personas y empresas del estudio, con sus casos y expedientes.' : 'Clientes de los casos y expedientes que tienes asignados.'}
    actions={direction && <Button onClick={() => setCreating(true)}>Nuevo cliente</Button>}>
    <section className="project-controls"><label className="project-search">Buscar clientes<input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Nombre, caso o expediente…" /></label></section>
    <Async state={data} loadingText="Cargando clientes…">{({clients, projects, cases}) => {
      const needle = q.trim().toLocaleLowerCase('es');
      const rows = clients.filter(c => !needle || [c.name, ...projects.filter(p => p.clientId === c.id).flatMap(p => [p.name, p.code, p.companyName ?? '', ...cases.filter(x => x.projectId === p.id).flatMap(x => [x.code, x.title])])].join(' ').toLocaleLowerCase('es').includes(needle));
      return rows.length ? <div className="client-list">{rows.map(c => {
        const ps = projects.filter(p => p.clientId === c.id), cs = cases.filter(x => ps.some(p => p.id === x.projectId));
        return <Card key={c.id} className="client-item" title={<Link to={'/clientes/' + c.id}>{c.name}</Link>} action={<Button secondary onClick={() => navigate('/clientes/' + c.id)}>Abrir ficha</Button>}>
          <p className="muted">{clientTypeLabel[c.type]}{c.archived ? ' · Archivado' : ''} · {ps.filter(p => p.kind === 'personal').length} personal(es) · {ps.filter(p => p.kind === 'business').length} empresarial(es) · {cs.length} expediente(s)</p>
          <ProjectTree projects={ps} cases={cs} />
        </Card>;
      })}</div> : <Card><Empty title={clients.length ? 'Ningún cliente coincide' : 'Aún no hay clientes'}>{clients.length ? 'Prueba con otro nombre.' : direction ? 'Registra el primer cliente con «Nuevo cliente».' : 'Verás aquí los clientes de tus casos asignados.'}</Empty></Card>;
    }}</Async>
    <ClientDialog open={creating} onClose={() => setCreating(false)} onSaved={c => { toast('Cliente registrado'); navigate('/clientes/' + c.id); }} />
  </Page>;
}

export function ClientDetailPage() {
  const {id = ''} = useParams();
  const {me} = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const data = useLoad(async s => {
    const [clients, projects, cases] = await Promise.all([all<ClientView>('/clients', 20, s), all<ProjectView>('/projects?clientId=' + id, 20, s), all<CaseView>('/cases?clientId=' + id, 20, s)]);
    return {client: clients.find(c => c.id === id), projects, cases};
  }, [id]);
  const [editing, setEditing] = useState(false);
  const [newKind, setNewKind] = useState<'personal' | 'business' | null>(null);
  const direction = isDirection(me?.user.role);
  const canCreate = direction || me?.user.role === 'lawyer';

  const groups = ['personal', 'business'] as const;
  return <Async state={data} loadingText="Cargando cliente…">{({client, projects, cases}) => !client
    ? <Page title="Cliente no disponible" description="No existe o no está en tu ámbito." actions={<Button secondary onClick={() => navigate('/clientes')}>← Volver a clientes</Button>}><></></Page>
    : <Page eyebrow={'CLIENTE · ' + clientTypeLabel[client.type].toUpperCase()} title={client.name} description={`${projects.length} caso(s) · ${cases.length} expediente(s)${client.archived ? ' · Archivado' : ''}`}
        actions={<>{direction && <Button secondary onClick={() => setEditing(true)}>Editar cliente</Button>}<Button secondary onClick={() => navigate('/clientes')}>← Clientes</Button></>}>
      {direction && <ClientPortalCard clientId={client.id} clientName={client.name} />}
      <div className="client-columns">{groups.map(k => {
        const ps = projects.filter(p => p.kind === k);
        return <Card key={k} title={<>{k === 'personal' ? 'Casos personales' : 'Casos empresariales'} <small className="cost-count">{ps.length}</small></>}
          action={canCreate && <Button secondary onClick={() => setNewKind(k)}>{k === 'personal' ? 'Nuevo caso personal' : 'Nuevo caso empresarial'}</Button>}>
          <p className="client-group-desc">{k === 'personal' ? 'Asuntos propios del cliente: familia, patrimonio, trabajo.' : 'Asuntos de las empresas del cliente.'}</p>
          {ps.length ? <ProjectTree projects={ps} cases={cases} /> : <Note>{k === 'personal' ? 'Sin casos personales.' : 'Sin casos empresariales.'}</Note>}
        </Card>;
      })}</div>
      <ClientDialog open={editing} client={client} onClose={() => setEditing(false)} onSaved={() => { toast('Cliente actualizado'); data.reload(); }} />
      <ProjectDialog open={newKind !== null} kind={newKind ?? undefined} clientId={client.id} onClose={() => setNewKind(null)} onSaved={p => { toast(`Caso ${p.code} creado en borrador`); navigate('/casos/' + p.id); }} />
    </Page>}
  </Async>;
}
