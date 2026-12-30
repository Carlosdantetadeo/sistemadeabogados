import {useEffect, useRef, useState, type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {api, ApiError} from '../api/client';
import {fmtDateTime} from '../labels';
import {Async, Button, Card, Empty, Note, Page, Tag, useLoad, useToast} from '../ui';
import {canRecord, playMp3, speakLocally, startRecording, stopSpeaking, toBase64, unlockAudio, warmVoices, type Recorder} from './agent-voice';

// Agente de voz del propietario (D10): solo superadmin y gerencia. Lee todo el CRM, finanzas incluidas; no cambia nada.
// Voz con Azure Speech (mismo proveedor del OCR): la app graba y la API transcribe; la respuesta llega en MP3 con voz
// peruana y sin nombres de clientes. De respaldo, solo voces locales del equipo. La memoria corta vive en esta pestaña (6 turnos, 30 minutos) y nunca se guarda la respuesta
// en el service worker ni en el servidor.

interface Cifra { label: string; valor: string; alerta?: boolean }
interface Tarjeta { titulo: string; cifras: Cifra[] }
interface Answer { texto: string; voz: string; tarjetas: Tarjeta[]; herramientas: string[]; pregunta: string; modo: 'ia' | 'sin_ia'; modelo?: string; consulta: string | null; aviso?: string; audio?: {tipo: string; datos: string} }
interface Turn { at: string; answer: Answer; rating?: 1 | -1 }

export const TOOL_LABEL: Record<string, string> = {
  resumen_financiero: 'Resumen financiero', cuotas_por_cobrar: 'Cuotas por cobrar', gastos_por_aprobar: 'Gastos por aprobar', finanzas_expediente: 'Finanzas del expediente',
  cobrado_por_mes: 'Cobrado por mes', resumen_cartera: 'Cartera', carga_del_equipo: 'Carga del equipo', buscar_expedientes: 'Buscar expedientes', resumen_expediente: 'Resumen del expediente',
  ver_expediente: 'Ficha', listar_actuaciones: 'Actuaciones', listar_plazos: 'Plazos', listar_tareas: 'Tareas', listar_audiencias: 'Audiencias', listar_documentos: 'Documentos', ver_agenda: 'Agenda', buscar_casos: 'Casos',
};
const EXAMPLES = ['¿Cómo vamos este mes?', '¿Quiénes tienen cuotas vencidas?', '¿Qué audiencias hay esta semana?', '¿Quién del equipo está más cargado?', '¿Cuánto cobramos en los últimos 3 meses?', '¿Hay gastos por aprobar?'];

const MEMORY_KEY = 'leixdei.agente';
const MEMORY_MS = 30 * 60 * 1000;
const loadMemory = (): Turn[] => { try { const m = JSON.parse(sessionStorage.getItem(MEMORY_KEY) || 'null'); return m && Date.now() - m.at < MEMORY_MS ? m.turns : []; } catch { return []; } };
const saveMemory = (turns: Turn[]) => { try { sessionStorage.setItem(MEMORY_KEY, JSON.stringify({at: Date.now(), turns: turns.slice(-6).map(t => ({...t, answer: {...t.answer, audio: undefined}}))})); } catch { /* sin espacio: se pierde la memoria corta */ } };

/** Lo que se oye: el MP3 de Azure si llegó; si no, la voz local del equipo (si tiene una en español). */
async function play(a: Answer) {
  if (a.audio?.datos && await playMp3(a.audio.datos)) return;
  speakLocally(a.voz);
}

export function AgentPage() {
  const toast = useToast();
  const [turns, setTurns] = useState<Turn[]>(loadMemory);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const [aloud, setAloud] = useState(() => localStorage.getItem('leixdei.agente.voz') !== 'no');
  const recorder = useRef<Recorder | null>(null);
  const stopTimer = useRef<number | undefined>(undefined);
  const endRef = useRef<HTMLDivElement>(null);
  const voiceInput = canRecord();

  useEffect(() => { saveMemory(turns); endRef.current?.scrollIntoView({behavior: 'smooth', block: 'end'}); }, [turns]);
  useEffect(() => { localStorage.setItem('leixdei.agente.voz', aloud ? 'si' : 'no'); if (!aloud) stopSpeaking(); }, [aloud]);
  useEffect(() => { warmVoices(); return () => { recorder.current?.cancel(); stopSpeaking(); window.clearTimeout(stopTimer.current); }; }, []);

  async function send(body: {pregunta?: string; audio?: {datos: string; tipo: string}}) {
    if (busy) return;
    setBusy(true); setError(''); stopSpeaking();
    const historial = turns.slice(-6).flatMap(t => [{rol: 'usuario', texto: t.answer.pregunta}, {rol: 'agente', texto: t.answer.texto}]);
    try {
      const answer = await api.post<Answer>('/agent', {...body, historial, voz: aloud});
      setTurns(ts => [...ts, {at: new Date().toISOString(), answer}].slice(-20));
      setText('');
      if (aloud) void play(answer);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'No se pudo completar la consulta.');
      if (body.pregunta) setText(body.pregunta);
    } finally { setBusy(false); }
  }
  const submit = (e?: FormEvent) => { e?.preventDefault(); unlockAudio(); const q = text.trim(); if (q) send({pregunta: q}); };

  /** Un toque empieza a grabar (máx. 30 s); otro toque termina y envía el audio a la API, que lo transcribe con Azure. */
  async function finish() {
    const r = recorder.current; recorder.current = null; window.clearTimeout(stopTimer.current); setListening(false);
    if (!r) return;
    const wav = await r.stop();
    if (wav.size < 46 + 16000 * 0.4) { setError('No se escuchó nada. Toca el micrófono, habla y vuelve a tocarlo.'); return; }
    send({audio: {datos: await toBase64(wav), tipo: 'audio/wav'}});
  }
  async function mic() {
    unlockAudio(); setError(''); stopSpeaking();
    if (listening) { void finish(); return; }
    try {
      recorder.current = await startRecording(); setListening(true);
      stopTimer.current = window.setTimeout(() => void finish(), 30_000);
    } catch { setError('Permite el micrófono para este sitio, o escribe la pregunta.'); }
  }

  async function rate(i: number, valoracion: 1 | -1, comentario?: string) {
    const t = turns[i]; if (!t?.answer.consulta) return;
    try {
      await api.post('/agent/feedback', {consulta: t.answer.consulta, valoracion, ...(comentario ? {comentario} : {})});
      setTurns(ts => ts.map((x, j) => j === i ? {...x, rating: valoracion} : x));
      toast(comentario ? 'Gracias, comentario enviado' : valoracion === 1 ? 'Gracias' : 'Gracias. Si quieres, cuéntanos qué faltó.');
    } catch (e) { toast((e as Error).message); }
  }

  const clear = () => { stopSpeaking(); setTurns([]); sessionStorage.removeItem(MEMORY_KEY); setError(''); };

  return <Page eyebrow="PROPIETARIO" title="Agente de voz" description="Pregunta por tu estudio con la voz o por escrito: finanzas, cobranza, expedientes, plazos, audiencias, clientes y equipo. Solo lee; no cambia nada."
    actions={<><Link className="button secondary" to="/agente/uso">Uso del agente</Link>{turns.length > 0 && <Button secondary onClick={clear}>Nueva conversación</Button>}</>}>
    <Card className="agent-console">
      <form className="agent-ask" onSubmit={submit}>
        {voiceInput && <button type="button" className={'agent-mic' + (listening ? ' on' : '')} onClick={mic} disabled={busy} aria-pressed={!!listening}
          aria-label={listening ? 'Terminar y enviar' : 'Preguntar con la voz'} title={listening ? 'Toca para terminar' : 'Toca y habla'}>
          <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7" /></svg>
        </button>}
        <label className="grow"><span className="sr-only">Pregunta</span>
          <input value={text} onChange={e => setText(e.target.value)} maxLength={500} disabled={busy || !!listening}
            placeholder={listening ? 'Te escucho… toca el micrófono para terminar' : 'Escribe tu pregunta o toca el micrófono'} /></label>
        <Button type="submit" disabled={busy || !!listening || !text.trim()}>{busy ? 'Consultando…' : 'Preguntar'}</Button>
      </form>
      <div className="agent-tools-row">
        <label className="check"><input type="checkbox" checked={aloud} onChange={e => setAloud(e.target.checked)} /> Responder en voz alta</label>
        {listening && <Tag tone="red">● Grabando (máx. 30 s)</Tag>}
        {busy && <span className="agent-thinking" role="status"><span className="spinner" aria-hidden="true" /> Revisando el CRM…</span>}
      </div>
      {error && <p role="alert" className="error-text">{error}</p>}
      {!turns.length && !busy && <div className="agent-examples"><b>Prueba con:</b>{EXAMPLES.map(q => <button key={q} type="button" className="filter-chip" onClick={() => { unlockAudio(); send({pregunta: q}); }}>{q}</button>)}</div>}
    </Card>

    {turns.map((t, i) => <AnswerCard key={t.at + i} turn={t} onRate={(v, c) => rate(i, v, c)} onReplay={() => { unlockAudio(); void play(t.answer); }} />)}
    <div ref={endRef} />
    <Note>Las cifras de las tarjetas salen de las mismas lecturas que Finanzas y la cartera. La pregunta pasa por Claude (Anthropic) para elegir qué consultar, y la voz por Azure, sin nombres de clientes; cada consulta queda en la auditoría y se guarda sin montos durante 90 días.</Note>
  </Page>;
}

function AnswerCard({turn, onRate, onReplay}: { turn: Turn; onRate: (v: 1 | -1, comment?: string) => void; onReplay: () => void }) {
  const {answer: a} = turn;
  const [comment, setComment] = useState('');
  const [sent, setSent] = useState(false);
  return <Card className="agent-answer">
    <div className="agent-q"><small>Tú preguntaste · {fmtDateTime(turn.at)}</small><b>{a.pregunta}</b></div>
    <p className="agent-text">{a.texto}</p>
    {a.tarjetas.map(c => <div key={c.titulo} className="agent-card">
      <small className="eyebrow">{c.titulo}</small>
      <div className="money-tiles">{c.cifras.map(x => <div key={x.label} className={x.alerta ? 'warn' : ''}><small>{x.label}</small><b>{x.valor}</b></div>)}</div>
    </div>)}
    {a.aviso && <Note>{a.aviso}</Note>}
    <div className="agent-foot">
      <div className="tags">{a.herramientas.map(h => <Tag key={h} tone="blue">{TOOL_LABEL[h] || h}</Tag>)}</div>
      <div className="row-actions">
        <Button secondary onClick={onReplay} label="Escuchar otra vez">🔊 Escuchar</Button>
        {a.consulta && <>
          <button type="button" className={'agent-rate' + (turn.rating === 1 ? ' on' : '')} onClick={() => onRate(1)} aria-label="Respuesta útil" aria-pressed={turn.rating === 1}>👍</button>
          <button type="button" className={'agent-rate' + (turn.rating === -1 ? ' on' : '')} onClick={() => onRate(-1)} aria-label="Respuesta no útil" aria-pressed={turn.rating === -1}>👎</button>
        </>}
      </div>
    </div>
    {turn.rating === -1 && !sent && <form className="agent-comment" onSubmit={e => { e.preventDefault(); if (comment.trim()) { onRate(-1, comment.trim()); setSent(true); } }}>
      <input value={comment} onChange={e => setComment(e.target.value)} maxLength={500} placeholder="¿Qué faltó o qué estuvo mal? (opcional)" aria-label="Comentario" />
      <Button secondary type="submit" disabled={!comment.trim()}>Enviar</Button>
    </form>}
  </Card>;
}

// ---------- Uso del agente ----------
interface Usage {
  dias: number; modelo: string; modelos: string[]; ia: boolean; vozServidor: boolean; puedeCambiarModelo: boolean;
  resumen: { total: number; errores: number; porVoz: number; positivas: number; negativas: number; costoUsd: string; msPromedio: number };
  porHerramienta: { herramienta: string; preguntas: number }[];
  preguntas: { id: string; fecha: string; persona: string; pregunta: string; porVoz: boolean; resultado: string; herramientas: string[]; modelo?: string; ms: number; costoUsd?: string; valoracion?: 1 | -1; comentario?: string; revisar: boolean }[];
}
const MODEL_LABEL: Record<string, string> = {sin_ia: 'Sin IA (gratis, básico)', 'claude-haiku-5-5': 'Claude Haiku (recomendado)', 'claude-sonnet-5-5': 'Claude Sonnet', 'claude-opus-5-5': 'Claude Opus (el más caro)'};

export function AgentUsagePage() {
  const toast = useToast();
  const [days, setDays] = useState(30);
  const data = useLoad(s => api.get<Usage>('/agent/usage?dias=' + days, s), [days]);
  const [saving, setSaving] = useState(false);
  async function choose(modelo: string) {
    setSaving(true);
    try { await api.post('/agent/config', {modelo}); toast('Modelo actualizado: se usa desde la próxima pregunta'); data.reload(); }
    catch (e) { toast((e as Error).message); } finally { setSaving(false); }
  }
  return <Page eyebrow="PROPIETARIO" title="Uso del agente" description="Qué se preguntó, qué respondió y cuánto costó. Las preguntas con 👎, con error o sin consulta aparecen primero para revisarlas."
    actions={<><div className="segmented" role="group" aria-label="Periodo">{[7, 30, 90].map(d => <button key={d} type="button" className={days === d ? 'active' : ''} onClick={() => setDays(d)}>{d} días</button>)}</div><Link className="button secondary" to="/agente">Volver al agente</Link></>}>
    <Async state={data} loadingText="Cargando uso…">{u => <>
      <div className="money-tiles big">
        <div><small>Preguntas</small><b>{u.resumen.total}</b></div>
        <div><small>Por voz</small><b>{u.resumen.porVoz}</b></div>
        <div className={u.resumen.negativas ? 'warn' : ''}><small>👍 / 👎</small><b>{u.resumen.positivas} / {u.resumen.negativas}</b></div>
        <div className={u.resumen.errores ? 'late' : ''}><small>Errores</small><b>{u.resumen.errores}</b></div>
        <div><small>Costo · tiempo medio</small><b>US$ {u.resumen.costoUsd} · {(u.resumen.msPromedio / 1000).toFixed(1)} s</b></div>
      </div>
      <div className="layout">
        <Card title="Preguntas">{u.preguntas.length ? u.preguntas.map(p => <div className="list-item" key={p.id}>
          <div className="grow"><b>{p.pregunta}</b>
            <small>{fmtDateTime(p.fecha)} · {p.persona}{p.porVoz ? ' · por voz' : ''} · {(p.ms / 1000).toFixed(1)} s{p.costoUsd ? ` · US$ ${p.costoUsd}` : ''}</small>
            <div className="tags">{p.revisar && <Tag tone="red">Revisar</Tag>}{p.resultado === 'error' && <Tag tone="red">Error</Tag>}{p.valoracion === 1 && <Tag>👍</Tag>}{p.valoracion === -1 && <Tag tone="gold">👎</Tag>}
              {p.herramientas.map(h => <Tag key={h} tone="blue">{TOOL_LABEL[h] || h}</Tag>)}</div>
            {p.comentario && <small>Comentario: «{p.comentario}»</small>}</div>
        </div>) : <Empty title="Sin preguntas en el periodo">Cuando se use el agente, aparecerán aquí.</Empty>}</Card>
        <div>
          <Card title="Modelo de IA">
            <label>Modelo que responde
              <select value={u.modelo} disabled={!u.puedeCambiarModelo || saving} onChange={e => choose(e.target.value)}>{u.modelos.map(m => <option key={m} value={m}>{MODEL_LABEL[m] || m}</option>)}</select></label>
            {!u.puedeCambiarModelo && <Note>Solo la superadministración cambia el modelo.</Note>}
            <Note>{u.ia ? 'Claude está configurado en el servidor.' : 'Falta la clave de Claude en el servidor: el agente responde en modo básico sin IA.'} {u.vozServidor ? 'La voz (Azure Speech, voz peruana) está configurada en el servidor.' : 'Falta la voz de Azure en el servidor: se escribe la pregunta y la respuesta se lee con la voz local del equipo, si tiene una.'}</Note>
          </Card>
          <Card title="Consultas más usadas">{u.porHerramienta.length ? u.porHerramienta.map(h => <div className="list-item" key={h.herramienta}><span className="grow">{TOOL_LABEL[h.herramienta] || h.herramienta}</span><b>{h.preguntas}</b></div>) : <Empty title="Todavía nada" />}</Card>
        </div>
      </div>
    </>}</Async>
  </Page>;
}
