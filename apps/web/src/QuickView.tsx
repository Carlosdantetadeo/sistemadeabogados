// Vista rápida del expediente: panel lateral para consultar (y trabajar) sin perder el lugar en la lista.
// Usa las mismas pestañas y permisos que la ficha completa; la API decide qué puede ver cada perfil.
import {createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode} from 'react';
import {Link, useLocation} from 'react-router-dom';
import {all, api} from './api/client';
import type {AssignmentView, CaseView, ProjectView} from './api/types';
import {useSession} from './auth/session';
import {caseTypeLabel, fmtDate, functionLabel} from './labels';
import {Async, Card, Note, useLoad} from './ui';
import {CaseStatusTag, KindTag} from './pages/Clients';
import {ActivitiesTab, DeadlinesTab, HearingsTab, HistoryTab, TasksTab} from './pages/Work';
import {DocumentsTab} from './pages/Documents';
import {FinanceTab} from './pages/Finance';

export type QuickTab = 'resumen' | 'actuaciones' | 'documentos' | 'tareas' | 'plazos' | 'audiencias' | 'historial' | 'finanzas' | 'equipo';
const tabs: [QuickTab, string][] = [['resumen', 'Resumen'], ['actuaciones', 'Actuaciones'], ['documentos', 'Documentos'], ['tareas', 'Tareas'], ['plazos', 'Plazos'],
  ['audiencias', 'Audiencias'], ['historial', 'Historial'], ['finanzas', 'Honorarios y gastos'], ['equipo', 'Equipo']];
const fullTab: Partial<Record<QuickTab, string>> = {actuaciones: 'actuaciones', documentos: 'documentos', tareas: 'tareas', plazos: 'plazos', audiencias: 'audiencias', historial: 'historial', finanzas: 'finanzas', equipo: 'equipo'};

interface State { id: string; ids: string[]; tab: QuickTab }
type Open = (caseId: string, ids?: string[], tab?: QuickTab) => void;
const Ctx = createContext<Open>(() => undefined);
export const useQuickView = () => useContext(Ctx);

export function QuickViewProvider({children}: { children: ReactNode }) {
  const [state, setState] = useState<State | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const location = useLocation();
  const open = useCallback<Open>((id, ids, tab = 'resumen') => {
    lastFocus.current = document.activeElement as HTMLElement | null;
    setState({id, ids: ids?.length ? [...new Set(ids)] : [id], tab});
  }, []);
  const close = useCallback(() => { setState(null); lastFocus.current?.focus?.(); }, []);
  // Al cambiar de página (p. ej. «Abrir ficha completa») se cierra.
  useEffect(() => { setState(null); }, [location.pathname]);
  return <Ctx.Provider value={open}>{children}
    <div className={'panel-backdrop' + (state ? ' open' : '')} onClick={close} aria-hidden="true" />
    <aside className={'side-panel' + (state ? ' open' : '')} aria-hidden={!state} aria-label="Vista rápida del expediente" role="dialog" aria-modal={!!state}>
      {state && <Panel key={state.id} state={state} setState={setState} close={close} />}
    </aside>
  </Ctx.Provider>;
}

function Panel({state, setState, close}: { state: State; setState: (s: State) => void; close: () => void }) {
  const {staffName} = useSession();
  const ref = useRef<HTMLDivElement>(null);
  const {id, ids, tab} = state;
  const idx = ids.indexOf(id);
  const step = (d: number) => { const next = ids[idx + d]; if (next) setState({id: next, ids, tab}); };
  const setTab = (t: QuickTab) => setState({...state, tab: t});
  const data = useLoad(async s => {
    const c = await api.get<CaseView>('/cases/' + id, s);
    const project = await api.get<ProjectView>('/projects/' + c.projectId, s).catch(() => undefined);
    return {c, project};
  }, [id]);

  useEffect(() => { ref.current?.querySelector<HTMLElement>('#panel-close')?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return; // un formulario abierto encima maneja su propio Escape
      const typing = (e.target as HTMLElement)?.closest?.('input,textarea,select');
      if (e.key === 'Escape') close();
      else if (!typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.ctrlKey && !e.metaKey) step(e.key === 'ArrowLeft' ? -1 : 1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  return <div ref={ref}>
    <div className="panel-pager">
      <button className="icon-btn" aria-label="Expediente anterior" disabled={idx <= 0} onClick={() => step(-1)}>‹</button>
      <span>{idx + 1} / {ids.length}</span>
      <button className="icon-btn" aria-label="Expediente siguiente" disabled={idx < 0 || idx >= ids.length - 1} onClick={() => step(1)}>›</button>
    </div>
    <Async state={data} loadingText="Cargando expediente…">{({c, project}) => <>
      <div className="panel-head">
        <div><span className="eyebrow">{c.code}{c.type ? ' · ' + (caseTypeLabel[c.type] ?? c.type) : ''}</span><h2>{c.title}</h2><CaseStatusTag status={c.status} /></div>
        <div className="panel-head-actions">
          <Link className="button secondary" to={'/expedientes/' + c.id + (fullTab[tab] ? '?tab=' + fullTab[tab] : '')}>Ficha completa →</Link>
          <button className="icon-btn" id="panel-close" aria-label="Cerrar vista rápida" onClick={close}>×</button>
        </div>
      </div>
      <div className="panel-strip">
        <div><small>Cliente</small>{project ? <Link to={'/clientes/' + project.clientId}>{project.clientName}</Link> : '—'}</div>
        <div><small>Caso</small>{project ? <><Link to={'/casos/' + project.id}>{project.name}</Link> <KindTag kind={project.kind} /></> : '—'}</div>
        <div><small>Responsable</small>{staffName(c.responsibleId)}</div>
        <div><small>Etapa</small>{c.stage || '—'}</div>
      </div>
      <div className="tabs" role="tablist" aria-label="Secciones del expediente">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="panel-content">
        {tab === 'resumen' && <Card title="Ficha rápida"><div className="meta-grid">
          <div><small>Estado</small><CaseStatusTag status={c.status} /></div>
          <div><small>Próxima acción</small>{c.nextAction || '—'}</div>
          {c.physicalLocation && <div><small>Ubicación del físico</small>{c.physicalLocation}</div>}
          <div><small>Seguimiento</small>{staffName(c.followupId)}</div>
          <div><small>Suplente</small>{staffName(c.backupId)}</div>
          {project && <div><small>Abogado líder del caso</small>{project.leadName}</div>}
          {project?.matter && <div><small>Materia</small>{project.matter}</div>}
        </div></Card>}
        {tab === 'actuaciones' && <ActivitiesTab caseId={c.id} />}
        {tab === 'documentos' && <DocumentsTab caseId={c.id} />}
        {tab === 'tareas' && <TasksTab caseId={c.id} />}
        {tab === 'plazos' && <DeadlinesTab caseId={c.id} />}
        {tab === 'audiencias' && <HearingsTab caseId={c.id} />}
        {tab === 'historial' && <HistoryTab caseId={c.id} />}
        {tab === 'finanzas' && <FinanceTab caseId={c.id} projectId={c.projectId} />}
        {tab === 'equipo' && <Team caseId={c.id} lead={project?.leadName} />}
      </div>
      <div className="panel-footer"><Note>Para editar el expediente, cambiar su estado o gestionar permisos, abre la ficha completa.</Note></div>
    </>}</Async>
  </div>;
}

function Team({caseId, lead}: { caseId: string; lead?: string }) {
  const {staffName} = useSession();
  const data = useLoad(s => all<AssignmentView>(`/cases/${caseId}/assignments`, 20, s), [caseId]);
  return <Async state={data} loadingText="Cargando equipo…">{as => {
    const current = as.filter(a => !a.validUntil || new Date(a.validUntil) > new Date());
    return <Card title="Equipo vigente">
      {current.length ? current.map(a => <div className="list-item" key={a.id}><div className="grow"><b>{staffName(a.userId)}</b><small>{functionLabel[a.function] ?? a.function} · desde {fmtDate(a.validFrom)}</small></div></div>) : <Note>Sin asignaciones vigentes.</Note>}
      {lead && <div className="list-item"><div className="grow"><b>{lead}</b><small>Abogado líder del caso</small></div></div>}
    </Card>;
  }}</Async>;
}

const icon = <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16" /></svg>;
/** Botón «Vista rápida» para cualquier lista que muestre expedientes. */
export function QuickButton({caseId, ids, tab, label}: { caseId: string; ids?: string[]; tab?: QuickTab; label: string }) {
  const open = useQuickView();
  return <button type="button" className="case-item-quick" title="Vista rápida" aria-label={'Vista rápida de ' + label} onClick={e => { e.stopPropagation(); e.preventDefault(); open(caseId, ids, tab); }}>{icon}</button>;
}
