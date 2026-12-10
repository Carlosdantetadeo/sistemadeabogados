import {useState} from 'react';
import {all, api} from '../api/client';
import type {ActivityView, AuditView, DeadlineView, HearingView, NoticeView, TaskView} from '../api/types';
import {useSession} from '../auth/session';
import {activityTypes, auditActionLabel, daysUntil, deadlineStatusLabel, fmtDateTime, fmtDay, practicing, priorityLabel, roleLabel, taskStatusLabel, today} from '../labels';
import {DocumentSelect, downloadVersion, useCaseDocuments} from './Documents';
import {PublishDialog} from './Portal';
import {Async, Button, Card, Empty, Field, FormDialog, Note, Reason, Select, Tag, invalid, useLoad, useToast} from '../ui';

/** Perú no tiene horario de verano: la hora local del formulario se guarda con -05:00. */
const limaIso = (local: string) => local.length === 16 ? local + ':00-05:00' : local;
const nowLocal = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'}).format(new Date()).replace(' ', 'T');
const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const optional = (f: FormData, k: string) => text(f, k) || undefined;

function StaffSelect({label, name, required, defaultValue, filter, empty}: { label: string; name: string; required?: boolean; defaultValue?: string; filter?: (role: string) => boolean; empty?: string }) {
  const {staff} = useSession();
  return <Select label={label} name={name} required={required} defaultValue={defaultValue ?? ''}>
    <option value="">{empty ?? 'Elige'}</option>
    {staff.filter(s => !filter || filter(s.role)).map(s => <option key={s.id} value={s.id}>{s.name} · {roleLabel[s.role]}</option>)}
  </Select>;
}

// ---------- Actuaciones ----------
export function ActivitiesTab({caseId}: { caseId: string }) {
  const {staffName} = useSession();
  const toast = useToast();
  const data = useLoad(s => all<ActivityView>(`/cases/${caseId}/activities`, 20, s).then(xs => xs.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))), [caseId]);
  const docs = useCaseDocuments(caseId);
  const [dialog, setDialog] = useState<'' | 'new' | ActivityView>('');
  const [publishing, setPublishing] = useState<ActivityView | null>(null);
  const {me} = useSession();
  const editing = typeof dialog === 'object' ? dialog : undefined;
  return <>
    <Card title="Actuaciones" action={<Button onClick={() => setDialog('new')}>Registrar actuación</Button>}>
      <Async state={data} loadingText="Cargando actuaciones…">{items => items.length ? <div className="timeline">
        {items.map(a => <div className="timeline-item" key={a.id}>
          <b>{a.title}</b> {a.type && <Tag tone="blue">{activityTypes[a.type] ?? a.type}</Tag>}
          <p className="activity-text">{a.description}</p>
          {a.nextAction && <small>Próximo paso: {a.nextAction}</small>}
          {a.documentIds?.map(id => { const d = docs.data?.find(x => x.id === id); return d?.currentVersionId ? <small key={id}>Documento: <button className="link-button" onClick={() => downloadVersion(d.currentVersionId!, d.title, d.mime).catch(e => toast((e as Error).message))}>{d.title}</button></small> : null; })}
          <small>{fmtDateTime(a.occurredAt)} · {staffName(a.authorId)} · <button className="link-button" onClick={() => setDialog(a)}>Corregir</button>{me?.user.role !== 'assistant' && <> · <button className="link-button" onClick={() => setPublishing(a)}>Publicar al cliente</button></>}</small>
        </div>)}
      </div> : <Empty title="Sin actuaciones">Registra escritos, resoluciones, reuniones o llamadas para llevar la historia del expediente.</Empty>}</Async>
    </Card>
    <FormDialog title={editing ? 'Corregir actuación' : 'Registrar actuación'} open={dialog !== ''} onClose={() => setDialog('')} submitLabel={editing ? 'Guardar corrección' : 'Registrar'} onSubmit={async f => {
      const body = {type: text(f, 'type'), title: text(f, 'title') || invalid('Indica un título.'), description: text(f, 'description') || invalid('Describe la actuación.'), occurredAt: limaIso(text(f, 'occurredAt')), nextAction: optional(f, 'nextAction')};
      if (editing) await api.patch('/activities/' + editing.id, {...body, reason: text(f, 'reason'), version: editing.version});
      else await api.post(`/cases/${caseId}/activities`, {...body, documentIds: optional(f, 'documentId') ? [text(f, 'documentId')] : undefined});
      toast(editing ? 'Actuación corregida' : 'Actuación registrada'); data.reload();
    }}>
      <div className="form-grid">
        <Select label="Tipo" name="type" key={editing?.id ?? 'new'} defaultValue={editing?.type ?? 'escrito'}>{Object.entries(activityTypes).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Field label="Fecha y hora" name="occurredAt" type="datetime-local" required key={'d' + (editing?.id ?? 'new')} defaultValue={editing ? nowLocalFrom(editing.occurredAt) : nowLocal()} />
      </div>
      <Field label="Título" name="title" required key={'t' + (editing?.id ?? 'new')} defaultValue={editing?.title} maxLength={200} />
      <TextArea label="Descripción" name="description" required key={'x' + (editing?.id ?? 'new')} defaultValue={editing?.description} />
      {!editing && <DocumentSelect docs={docs.data ?? []} label="Documento relacionado (opcional)" name="documentId" />}
      <Field label="Próximo paso (opcional)" name="nextAction" key={'n' + (editing?.id ?? 'new')} defaultValue={editing?.nextAction} maxLength={200} />
      {editing && <Reason label="Motivo de la corrección" />}
      <Note>Las correcciones guardan la versión anterior en el historial.</Note>
    </FormDialog>
    <PublishDialog caseId={caseId} target={publishing ? {kind: 'activity', id: publishing.id, revisionId: publishing.revisionId, version: publishing.version, title: publishing.title} : null} onClose={() => setPublishing(null)} onDone={data.reload} />
  </>;
}
const nowLocalFrom = (iso: string) => new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'}).format(new Date(iso)).replace(' ', 'T');

function TextArea({label, name, required, defaultValue}: { label: string; name: string; required?: boolean; defaultValue?: string }) {
  return <div className="field"><label htmlFor={'ta-' + name}>{label}</label><textarea id={'ta-' + name} name={name} required={required} defaultValue={defaultValue} maxLength={4000} /></div>;
}

// ---------- Tareas ----------
export function TasksTab({caseId}: { caseId: string }) {
  const {me, staffName} = useSession();
  const toast = useToast();
  const data = useLoad(s => all<TaskView>(`/cases/${caseId}/tasks`, 20, s), [caseId]);
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState<TaskView | null>(null);
  const [showDone, setShowDone] = useState(false);
  const move = async (t: TaskView, status: TaskView['status']) => { await api.patch('/tasks/' + t.id, {status, version: t.version}).then(() => { toast(`Tarea «${t.title}»: ${taskStatusLabel[status]!.toLowerCase()}`); data.reload(); }, e => toast((e as Error).message)); };
  return <>
    <Card title="Tareas" action={<Button onClick={() => setCreating(true)}>Nueva tarea</Button>}>
      <Async state={data} loadingText="Cargando tareas…">{items => {
        const open = items.filter(t => t.status === 'pending' || t.status === 'in_progress').sort((a, b) => (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'));
        const closed = items.filter(t => !open.includes(t));
        return <>
          {open.length ? open.map(t => <TaskRow key={t.id} t={t} assignee={staffName(t.assigneeId)} canMove={me?.user.role !== 'assistant' || t.assigneeId === me?.user.id}
            onStart={() => move(t, 'in_progress')} onDone={() => move(t, 'completed')} onCancel={() => setCancelling(t)} />) : <Empty title="Sin tareas abiertas">Crea tareas para repartir el trabajo del expediente.</Empty>}
          {closed.length > 0 && <button className="link-button" onClick={() => setShowDone(v => !v)}>{showDone ? 'Ocultar' : 'Ver'} tareas cerradas ({closed.length})</button>}
          {showDone && closed.map(t => <TaskRow key={t.id} t={t} assignee={staffName(t.assigneeId)} canMove={false} />)}
        </>;
      }}</Async>
    </Card>
    <FormDialog title="Nueva tarea" open={creating} onClose={() => setCreating(false)} submitLabel="Crear tarea" onSubmit={async f => {
      await api.post(`/cases/${caseId}/tasks`, {title: text(f, 'title') || invalid('Indica la tarea.'), assigneeId: text(f, 'assigneeId') || invalid('Elige a quién se asigna.'), dueOn: text(f, 'dueOn') || invalid('Indica para cuándo.'), priority: text(f, 'priority')});
      toast('Tarea creada'); data.reload();
    }}>
      <Field label="Tarea" name="title" required maxLength={200} />
      <div className="form-grid three">
        <StaffSelect label="Asignar a" name="assigneeId" required defaultValue={me?.user.id} />
        <Field label="Para el" name="dueOn" type="date" required defaultValue={today()} />
        <Select label="Prioridad" name="priority" defaultValue="normal">{Object.entries(priorityLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      </div>
      <Note>La persona debe tener acceso al expediente. Recibirá un aviso cerca del vencimiento.</Note>
    </FormDialog>
    <FormDialog title="Cancelar tarea" open={!!cancelling} onClose={() => setCancelling(null)} submitLabel="Cancelar tarea" onSubmit={async f => {
      await api.patch('/tasks/' + cancelling!.id, {status: 'cancelled', reason: text(f, 'reason'), version: cancelling!.version}); toast('Tarea cancelada'); data.reload();
    }}>
      <p>{cancelling?.title}</p>
      <Reason label="Motivo de la cancelación" />
    </FormDialog>
  </>;
}

function TaskRow({t, assignee, canMove, onStart, onDone, onCancel}: { t: TaskView; assignee: string; canMove: boolean; onStart?: () => void; onDone?: () => void; onCancel?: () => void }) {
  const left = t.dueOn ? daysUntil(t.dueOn) : undefined;
  const open = t.status === 'pending' || t.status === 'in_progress';
  return <div className="list-item task-item">
    <div className="grow"><b>{t.title}</b>
      <div className="tags">
        <Tag tone={t.status === 'completed' ? '' : t.status === 'cancelled' ? 'gold' : 'blue'}>{taskStatusLabel[t.status]}</Tag>
        {t.priority === 'high' && <Tag tone="red">Prioridad alta</Tag>}
        {open && left !== undefined && left < 0 && <Tag tone="red">Vencida hace {-left} día(s)</Tag>}
        {open && left === 0 && <Tag tone="gold">Vence hoy</Tag>}
      </div>
      <small>{assignee}{t.dueOn ? ' · para el ' + fmtDay(t.dueOn) : ''}</small></div>
    {canMove && open && <div className="actions">
      {t.status === 'pending' && <Button secondary onClick={onStart}>Empezar</Button>}
      <Button onClick={onDone}>Hecha</Button>
      <Button secondary onClick={onCancel}>Cancelar</Button>
    </div>}
  </div>;
}

// ---------- Notificaciones y plazos ----------
export function DeadlinesTab({caseId}: { caseId: string }) {
  const {me, staffName} = useSession();
  const toast = useToast();
  const data = useLoad(async s => {
    const [notices, deadlines] = await Promise.all([all<NoticeView>(`/cases/${caseId}/notices`, 20, s), all<DeadlineView>(`/cases/${caseId}/deadlines`, 20, s)]);
    return {notices: notices.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)), deadlines};
  }, [caseId]);
  const docs = useCaseDocuments(caseId);
  const [dialog, setDialog] = useState<'' | 'notice' | {deadlineFor: NoticeView} | {file: DeadlineView} | {cancel: DeadlineView} | {resolve: NoticeView}>('');
  const [withDeadline, setWithDeadline] = useState(true);
  const canPractice = practicing(me?.user.role);
  const verify = async (d: DeadlineView) => {
    try { await api.post(`/deadlines/${d.id}/verify`, {revisionId: d.revisionId, decision: 'verify', reason: 'Verificado contra la notificación', version: d.version}); toast('Plazo verificado'); data.reload(); }
    catch (e) { toast((e as Error).message); }
  };
  const deadlineFields = <>
    <Field label="Qué hay que hacer" name="dTitle" required maxLength={200} />
    <div className="form-grid">
      <Field label="Vence el" name="dueOn" type="date" required />
      <Field label="Hora límite (opcional)" name="cutoffTime" type="time" />
    </div>
    <Field label="Fundamento (norma o resolución y cómputo)" name="basis" required maxLength={500} />
    <div className="form-grid">
      <StaffSelect label="Responsable" name="responsibleId" required defaultValue={me?.user.id} />
      <StaffSelect label="Suplente (opcional)" name="backupId" empty="Sin suplente" />
    </div>
    <label className="check"><input type="checkbox" name="requestVerification" />Pedir que otra persona del estudio verifique este plazo</label>
  </>;
  const deadlineBody = (f: FormData) => ({title: text(f, 'dTitle') || invalid('Indica qué hay que hacer.'), dueOn: text(f, 'dueOn') || invalid('Indica el vencimiento.'), cutoffTime: optional(f, 'cutoffTime'), timezone: 'America/Lima', basis: text(f, 'basis') || invalid('Indica el fundamento.'),
    responsibleId: text(f, 'responsibleId') || invalid('Elige el responsable.'), backupId: optional(f, 'backupId'), requestVerification: f.get('requestVerification') === 'on' || undefined});
  const target = typeof dialog === 'object' ? dialog : undefined;

  return <Async state={data} loadingText="Cargando plazos…">{({notices, deadlines}) => {
    const open = deadlines.filter(d => ['pending_verification', 'active', 'overdue_unfiled'].includes(d.status)).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    const closed = deadlines.filter(d => !open.includes(d));
    return <>
      <Card title="Plazos" action={<Button onClick={() => { setWithDeadline(true); setDialog('notice'); }}>Registrar notificación</Button>}>
        {open.length ? open.map(d => {
          const left = daysUntil(d.dueOn);
          return <div className="list-item deadline-item" key={d.id}>
            <div className={'deadline-days' + (left < 0 ? ' late' : left <= 3 ? ' soon' : '')}><b>{left < 0 ? -left : left}</b><small>{left < 0 ? 'días vencido' : left === 0 ? 'hoy' : left === 1 ? 'día' : 'días'}</small></div>
            <div className="grow"><b>{d.title}</b>
              <div className="tags"><Tag tone={d.status === 'active' ? 'blue' : 'gold'}>{deadlineStatusLabel[d.status]}</Tag></div>
              <small>Vence {fmtDay(d.dueOn)}{d.cutoffTime ? ' a las ' + d.cutoffTime : ''} · {staffName(d.responsibleId)}{d.backupId ? ' (suplente: ' + staffName(d.backupId) + ')' : ''}</small>
              {d.basis && <small>Fundamento: {d.basis}</small>}</div>
            <div className="actions">
              {d.status === 'pending_verification' && canPractice && d.registeredBy !== me?.user.id && <Button onClick={() => verify(d)}>Verificar</Button>}
              <Button onClick={() => setDialog({file: d})}>Presentado</Button>
              <Button secondary onClick={() => setDialog({cancel: d})}>Anular</Button>
            </div>
          </div>;
        }) : <Empty title="Sin plazos vigentes">Registra cada notificación al recibirla; si genera un plazo, se agenda y avisa al responsable.</Empty>}
        {closed.length > 0 && <details className="advanced"><summary>Plazos resueltos ({closed.length})</summary>
          {closed.map(d => <div className="list-item" key={d.id}><div className="grow"><b>{d.title}</b><small>{deadlineStatusLabel[d.status]} · vencía {fmtDay(d.dueOn)}{d.filedAt ? ' · presentado ' + fmtDateTime(d.filedAt) : ''}</small></div></div>)}
        </details>}
      </Card>
      <Card title="Notificaciones recibidas">
        {notices.length ? notices.map(n => {
          const linked = deadlines.filter(d => d.noticeId === n.id);
          return <div className="list-item" key={n.id}><div className="grow"><b>{n.title || n.source}</b>
            <div className="tags"><Tag tone={n.status === 'treated' ? '' : 'gold'}>{n.status === 'treated' ? 'Tratada' : 'Por tratar'}</Tag></div>
            <small>{n.source} · recibida {fmtDateTime(n.receivedAt)} · {linked.length ? `${linked.length} plazo(s)` : 'sin plazos'}{n.supportVersionId ? ' · con documento' : ''}</small></div>
            {n.status === 'untreated' && <div className="actions">
              <Button secondary onClick={() => setDialog({deadlineFor: n})}>Agregar plazo</Button>
              {canPractice && <Button secondary onClick={() => setDialog({resolve: n})}>Marcar tratada</Button>}
            </div>}
          </div>;
        }) : <Note>Aún no hay notificaciones registradas en este expediente.</Note>}
      </Card>

      <FormDialog wide title="Registrar notificación" open={dialog === 'notice'} onClose={() => setDialog('')} submitLabel="Registrar" onSubmit={async f => {
        const notice = await api.post<NoticeView>(`/cases/${caseId}/notices`, {source: text(f, 'source'), receivedAt: limaIso(text(f, 'receivedAt')), title: text(f, 'title') || invalid('Indica qué se notificó.'), supportVersionId: docs.data?.find(d => d.id === text(f, 'supportId'))?.currentVersionId});
        if (withDeadline) await api.post(`/notices/${notice.id}/deadlines`, deadlineBody(f));
        toast(withDeadline ? 'Notificación y plazo registrados' : 'Notificación registrada'); data.reload();
      }}>
        <Field label="Qué se notificó" name="title" required maxLength={200} hint="Por ejemplo: Resolución 3, traslado de la demanda" />
        <div className="form-grid">
          <Select label="Medio" name="source" defaultValue="SINOE">{['SINOE', 'Casilla electrónica', 'Cédula física', 'Mesa de partes', 'Correo electrónico', 'Otro'].map(s => <option key={s}>{s}</option>)}</Select>
          <Field label="Recibida el" name="receivedAt" type="datetime-local" required defaultValue={nowLocal()} />
        </div>
        <DocumentSelect docs={docs.data ?? []} label="Documento notificado (opcional)" name="supportId" />
        <label className="check"><input type="checkbox" checked={withDeadline} onChange={e => setWithDeadline(e.target.checked)} />Esta notificación genera un plazo</label>
        {withDeadline && <div className="sub-form">{deadlineFields}</div>}
        <Note>El sistema no calcula plazos: indica la fecha de vencimiento ya computada y su fundamento.</Note>
      </FormDialog>

      <FormDialog wide title="Agregar plazo" open={!!target && 'deadlineFor' in target} onClose={() => setDialog('')} submitLabel="Registrar plazo" onSubmit={async f => {
        await api.post(`/notices/${(target as {deadlineFor: NoticeView}).deadlineFor.id}/deadlines`, deadlineBody(f)); toast('Plazo registrado'); data.reload();
      }}>{deadlineFields}</FormDialog>

      <FormDialog title="Marcar como presentado" open={!!target && 'file' in target} onClose={() => setDialog('')} submitLabel="Marcar presentado" onSubmit={async f => {
        const d = (target as {file: DeadlineView}).file;
        await api.post(`/deadlines/${d.id}/transitions`, {status: 'filed', filedAt: limaIso(text(f, 'filedAt')), receiptReference: optional(f, 'receipt'), version: d.version}); toast('Plazo presentado'); data.reload();
      }}>
        <Field label="Presentado el" name="filedAt" type="datetime-local" required defaultValue={nowLocal()} />
        <Field label="Cargo o referencia (opcional)" name="receipt" maxLength={200} />
      </FormDialog>

      <FormDialog title="Anular plazo" open={!!target && 'cancel' in target} onClose={() => setDialog('')} submitLabel="Anular plazo" onSubmit={async f => {
        const d = (target as {cancel: DeadlineView}).cancel;
        await api.post(`/deadlines/${d.id}/transitions`, {status: 'cancelled', reason: text(f, 'reason'), version: d.version}); toast('Plazo anulado'); data.reload();
      }}><Reason label="Motivo de la anulación" /></FormDialog>

      <FormDialog title="Marcar notificación como tratada" open={!!target && 'resolve' in target} onClose={() => setDialog('')} submitLabel="Marcar tratada" onSubmit={async f => {
        const n = (target as {resolve: NoticeView}).resolve, ids = deadlines.filter(d => d.noticeId === n.id).map(d => d.id);
        await api.post(`/notices/${n.id}/resolve`, {deadlineIds: ids.length ? ids : undefined, noDeadlineReason: ids.length ? undefined : text(f, 'reason') || invalid('Indica por qué no genera plazo.'), version: n.version}); toast('Notificación tratada'); data.reload();
      }}>
        {target && 'resolve' in target && deadlines.some(d => d.noticeId === target.resolve.id)
          ? <Note>Sus plazos quedan vinculados. Los plazos por verificar deben verificarse antes.</Note>
          : <Reason label="Por qué no genera plazo" />}
      </FormDialog>
    </>;
  }}</Async>;
}

// ---------- Audiencias ----------
export function HearingsTab({caseId}: { caseId: string }) {
  const toast = useToast();
  const data = useLoad(s => all<HearingView>(`/cases/${caseId}/hearings`, 20, s).then(xs => xs.sort((a, b) => a.startsAt.localeCompare(b.startsAt))), [caseId]);
  const [creating, setCreating] = useState(false);
  return <>
    <Card title="Audiencias y diligencias" action={<Button onClick={() => setCreating(true)}>Programar</Button>}>
      <Async state={data} loadingText="Cargando audiencias…">{items => items.length ? items.map(h => {
        const past = h.startsAt < new Date().toISOString();
        return <div className="list-item" key={h.id}><div className="grow"><b>{h.title}</b><small>{fmtDateTime(h.startsAt)}{past ? ' · realizada' : ''}</small></div></div>;
      }) : <Empty title="Sin audiencias">Programa audiencias, informes orales o diligencias; aparecen en la agenda del equipo.</Empty>}</Async>
    </Card>
    <FormDialog title="Programar audiencia" open={creating} onClose={() => setCreating(false)} submitLabel="Programar" onSubmit={async f => {
      await api.post(`/cases/${caseId}/hearings`, {title: text(f, 'title') || invalid('Indica la audiencia.'), startsAt: limaIso(text(f, 'startsAt') || invalid('Indica fecha y hora.')), timezone: 'America/Lima'});
      toast('Audiencia programada'); data.reload();
    }}>
      <Field label="Audiencia o diligencia" name="title" required maxLength={200} hint="Por ejemplo: Audiencia única, Juzgado de Paz Letrado de Miraflores" />
      <Field label="Fecha y hora" name="startsAt" type="datetime-local" required />
    </FormDialog>
  </>;
}

// ---------- Historial ----------
export function HistoryTab({caseId}: { caseId: string }) {
  const {staffName} = useSession();
  const data = useLoad(s => all<AuditView>(`/cases/${caseId}/history`, 20, s).then(xs => xs.reverse()), [caseId]);
  return <Card title="Historial del expediente">
    <Async state={data} loadingText="Cargando historial…">{items => items.length ? <div className="timeline">
      {items.map(e => <div className="timeline-item" key={e.id}><b>{auditActionLabel[e.action] ?? e.action}</b><small>{fmtDateTime(e.occurredAt)} · {staffName(e.actorId)}{e.reason ? ' · ' + e.reason : ''}</small></div>)}
    </div> : <Note>Sin eventos registrados.</Note>}</Async>
    <Note>El historial no se puede editar ni borrar. No incluye movimientos económicos.</Note>
  </Card>;
}
