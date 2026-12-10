import {useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {all, api, qs} from '../api/client';
import type {AgendaItem, CalendarView, MailboxView} from '../api/types';
import {useSession} from '../auth/session';
import {addDays, daysUntil, deadlineStatusLabel, fmtDay, isDirection, roleLabel, taskStatusLabel, today} from '../labels';
import {Async, Button, Card, Empty, Field, FormDialog, Note, Page, Select, Tag, invalid, useLoad, useToast} from '../ui';
import {QuickButton, type QuickTab} from '../QuickView';

const kindLabel: Record<AgendaItem['kind'], string> = {task: 'Tarea', hearing: 'Audiencia', deadline: 'Plazo'};
const ranges = {hoy: 'Hoy', semana: 'Próximos 7 días', mes: 'Próximos 30 días'} as const;
type Range = keyof typeof ranges;

export function AgendaPage() {
  const {staffName} = useSession();
  const [params, setParams] = useSearchParams();
  const range = (params.get('rango') as Range) in ranges ? params.get('rango') as Range : 'semana';
  const mine = params.get('todo') !== '1';
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); setParams(p, {replace: true}); };
  const from = today(), to = addDays(from, range === 'hoy' ? 0 : range === 'semana' ? 7 : 30);
  const data = useLoad(s => all<AgendaItem>('/agenda' + qs({from, to, mine: mine ? 'true' : 'false'}), 10, s), [from, to, mine]);

  return <Page eyebrow="TRABAJO DIARIO" title="Agenda" description="Plazos, audiencias y tareas de tus expedientes. Lo vencido sin resolver aparece primero.">
    <section className="project-controls agenda-controls" aria-label="Filtrar agenda">
      <div className="segmented" role="group" aria-label="Periodo">
        {(Object.keys(ranges) as Range[]).map(r => <button key={r} className={r === range ? 'active' : ''} aria-pressed={r === range} onClick={() => set('rango', r === 'semana' ? '' : r)}>{ranges[r]}</button>)}
      </div>
      <div className="segmented" role="group" aria-label="Alcance">
        <button className={mine ? 'active' : ''} aria-pressed={mine} onClick={() => set('todo', '')}>Lo mío</button>
        <button className={!mine ? 'active' : ''} aria-pressed={!mine} onClick={() => set('todo', '1')}>Todo el estudio</button>
      </div>
    </section>
    <Async state={data} loadingText="Cargando agenda…">{items => {
      if (!items.length) return <Card><Empty title="Nada pendiente en este periodo">{mine ? 'No tienes plazos, audiencias ni tareas abiertas. Prueba «Todo el estudio».' : 'No hay plazos, audiencias ni tareas en este periodo.'}</Empty></Card>;
      const ids = [...new Set(items.map(i => i.caseId))], overdue = items.filter(i => i.overdue), days = new Map<string, AgendaItem[]>();
      for (const i of items.filter(i => !i.overdue)) days.set(i.date, [...(days.get(i.date) ?? []), i]);
      return <>
        {overdue.length > 0 && <Card title={<>Vencido sin resolver <small className="cost-count">{overdue.length}</small></>} className="agenda-overdue">
          {overdue.map(i => <AgendaRow key={i.kind + i.id} i={i} ids={ids} who={staffName(i.assigneeId)} />)}
        </Card>}
        {[...days.entries()].map(([d, xs]) => <Card key={d} title={<>{d === today() ? 'Hoy · ' : daysUntil(d) === 1 ? 'Mañana · ' : ''}{fmtDay(d)}</>}>
          {xs.map(i => <AgendaRow key={i.kind + i.id} i={i} ids={ids} who={staffName(i.assigneeId)} />)}
        </Card>)}
      </>;
    }}</Async>
  </Page>;
}

const agendaTab: Record<AgendaItem['kind'], QuickTab> = {task: 'tareas', hearing: 'audiencias', deadline: 'plazos'};
function AgendaRow({i, ids, who}: { i: AgendaItem; ids: string[]; who: string }) {
  const status = i.kind === 'deadline' ? deadlineStatusLabel[i.status ?? ''] : i.kind === 'task' ? taskStatusLabel[i.status ?? ''] : undefined;
  return <div className={'list-item agenda-item kind-' + i.kind}>
    <div className="agenda-time">{i.time ?? (i.overdue ? fmtDay(i.date) : '—')}</div>
    <div className="grow"><b>{i.title}</b>
      <div className="tags"><Tag tone={i.kind === 'deadline' ? 'red' : i.kind === 'hearing' ? 'blue' : ''}>{kindLabel[i.kind]}</Tag>{status && <Tag tone="gold">{status}</Tag>}{i.priority === 'high' && <Tag tone="red">Prioridad alta</Tag>}</div>
      <small><Link to={'/expedientes/' + i.caseId}>{i.caseCode} · {i.caseTitle}</Link>{i.assigneeId ? ' · ' + who : ''}</small></div>
    <QuickButton caseId={i.caseId} ids={ids} tab={agendaTab[i.kind]} label={i.caseTitle} />
  </div>;
}

// ---------- Casillas electrónicas ----------
export function MailboxesPage() {
  const {me, staff, staffName} = useSession();
  const toast = useToast();
  const direction = isDirection(me?.user.role);
  const data = useLoad(s => all<MailboxView>('/mailboxes', 10, s), []);
  const calendars = useLoad(s => direction ? all<CalendarView>('/calendars', 5, s) : Promise.resolve([] as CalendarView[]), [direction]);
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState<MailboxView | null>(null);
  const t = today();
  const options = (empty?: string) => <>{empty && <option value="">{empty}</option>}{staff.map(s => <option key={s.id} value={s.id}>{s.name} · {roleLabel[s.role]}</option>)}</>;

  return <Page eyebrow="TRABAJO DIARIO" title="Casillas electrónicas" description="Revisión diaria de SINOE y otras casillas: quién revisa, a qué hora y cuántas notificaciones llegaron."
    actions={direction && <Button onClick={() => setCreating(true)}>Nueva casilla</Button>}>
    <Async state={data} loadingText="Cargando casillas…">{items => items.length ? <Card title="Casillas a tu cargo">
      {items.map(m => {
        const done = m.lastCheckOn === t, canCheck = direction || [m.responsibleId, m.backupId].includes(me?.user.id);
        return <div className="list-item" key={m.id}>
          <div className="grow"><b>{m.alias}</b>
            <div className="tags"><Tag tone={done ? '' : 'gold'}>{done ? `Revisada hoy · ${m.lastNoticeCount ?? 0} notificación(es)` : 'Pendiente de revisar hoy'}</Tag></div>
            <small>Revisar a las {m.checkTime} · responsable {staffName(m.responsibleId)}{m.backupId ? ' · suplente ' + staffName(m.backupId) : ''}{m.lastCheckOn && !done ? ' · última revisión ' + fmtDay(m.lastCheckOn) : ''}</small></div>
          {canCheck && !done && <Button onClick={() => setChecking(m)}>Confirmar revisión de hoy</Button>}
        </div>;
      })}
    </Card> : <Card><Empty title="Sin casillas configuradas">{direction ? 'Registra cada casilla electrónica del estudio con su responsable y hora de revisión.' : 'Gerencia todavía no te asignó casillas.'}</Empty></Card>}</Async>
    <Note>El sistema no se conecta a SINOE ni guarda contraseñas judiciales: registra que la revisión se hizo. Si falta la revisión a la hora indicada, avisa al suplente o a gerencia. Las notificaciones encontradas se registran en el expediente, pestaña «Plazos».</Note>

    <FormDialog title="Confirmar revisión de hoy" open={!!checking} onClose={() => setChecking(null)} submitLabel="Confirmar revisión" onSubmit={async f => {
      const n = Number(f.get('noticeCount'));
      if (!Number.isInteger(n) || n < 0) invalid('Indica cuántas notificaciones llegaron (0 si no hubo).');
      await api.post(`/mailboxes/${checking!.id}/daily-checks`, {date: t, noticeCount: n, observation: String(f.get('observation') ?? '').trim() || undefined, confirmed: true});
      toast('Revisión confirmada'); data.reload();
    }}>
      <p><b>{checking?.alias}</b> · {fmtDay(t)}</p>
      <Field label="Notificaciones nuevas" name="noticeCount" type="number" min={0} required defaultValue="0" />
      <Field label="Observación (opcional)" name="observation" maxLength={500} />
    </FormDialog>

    <FormDialog title="Nueva casilla" open={creating} onClose={() => setCreating(false)} submitLabel="Registrar casilla" onSubmit={async f => {
      const g = (k: string) => String(f.get(k) ?? '').trim() || undefined;
      const calendarId = calendars.data?.[0]?.id ?? invalid('Falta el calendario del estudio.');
      const backupId = g('backupId'), responsibleId = g('responsibleId') ?? invalid('Elige el responsable.');
      if (backupId && backupId === responsibleId) invalid('El suplente debe ser otra persona.');
      await api.post('/mailboxes', {alias: g('alias') ?? invalid('Indica un nombre.'), holderId: g('holderId') ?? responsibleId, responsibleId, backupId, supervisorId: g('supervisorId'), calendarId, checkTime: g('checkTime') ?? '09:00', timezone: 'America/Lima'});
      toast('Casilla registrada'); data.reload();
    }}>
      <Field label="Nombre de la casilla" name="alias" required maxLength={120} hint="Por ejemplo: SINOE de Monica Jauregui" />
      <div className="form-grid">
        <Select label="Titular de la casilla" name="holderId" defaultValue="">{options('Igual que el responsable')}</Select>
        <Field label="Hora de revisión" name="checkTime" type="time" required defaultValue="09:00" />
        <Select label="Responsable de revisar" name="responsibleId" required defaultValue={me?.user.id}>{options('Elige')}</Select>
        <Select label="Suplente (opcional)" name="backupId" defaultValue="">{options('Sin suplente')}</Select>
      </div>
      <Select label="Supervisor (opcional)" name="supervisorId" defaultValue="">{options('Gerencia')}</Select>
    </FormDialog>
  </Page>;
}

