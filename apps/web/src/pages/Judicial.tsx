import {useState} from 'react';
import {api} from '../api/client';
import type {CaseView, JudicialAction, JudicialDraft, JudicialFields, JudicialImportResult} from '../api/types';
import {fmtDate} from '../labels';
import {Button, Card, Field, FormDialog, Note, Reason, Tag, useToast} from '../ui';

/** Casillas de la ficha judicial en el orden del reporte del CEJ. Las mismas para texto pegado y OCR. */
export const judicialLabels: [keyof JudicialFields, string][] = [
  ['numero', 'N.° de expediente'], ['organo', 'Órgano jurisdiccional'], ['distrito', 'Distrito judicial'], ['juez', 'Juez'], ['especialista', 'Especialista legal'],
  ['fechaInicio', 'Fecha de inicio'], ['proceso', 'Proceso'], ['especialidad', 'Especialidad'], ['materia', 'Materia(s)'], ['estado', 'Estado'], ['etapa', 'Etapa procesal'],
  ['fechaConclusion', 'Fecha de conclusión'], ['motivoConclusion', 'Motivo de conclusión'], ['ubicacion', 'Ubicación'], ['observacion', 'Observación'], ['sumilla', 'Sumilla'],
];
const dateKeys = new Set(['fechaInicio', 'fechaConclusion']);
const roleText = (r: string) => r.charAt(0) + r.slice(1).toLowerCase();
const actionTitle = (a: JudicialAction) => a.resolucion ? `Resolución ${a.resolucion}${a.acto ? ' · ' + a.acto : ''}` : a.acto && a.acto !== 'ESCRITO' ? a.acto : 'Escrito';

/** Tarjeta del resumen con los datos judiciales importados y el acceso al importador. */
export function JudicialCard({c, onSaved}: { c: CaseView; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const j = c.judicial;
  return <>
    <Card title="Datos judiciales" action={<Button secondary onClick={() => setOpen(true)}>Importar desde CEJ</Button>}>
      {j && Object.keys(j.fields).length ? <>
        <div className="meta-grid">{judicialLabels.filter(([k]) => j.fields[k]).map(([k, l]) => <div key={k} className={k === 'sumilla' ? 'span-all' : ''}><small>{l}</small>{dateKeys.has(k) ? fmtDate(j.fields[k]!) : j.fields[k]}</div>)}</div>
        {j.parties.length > 0 && <div className="judicial-parties"><small>Partes procesales</small>{j.parties.map((p, i) => <div key={i}><Tag tone="blue">{roleText(p.rol)}</Tag> {p.nombre}{p.tipoPersona === 'JURIDICA' ? ' (persona jurídica)' : ''}</div>)}</div>}
        {j.importedAt && <small className="muted">Actualizado el {fmtDate(j.importedAt)} desde {j.source === 'ocr' ? 'el texto OCR de un documento' : 'el reporte del CEJ'}.</small>}
      </> : <Note>Sin datos judiciales. Abre el expediente en la Consulta de Expedientes Judiciales (CEJ) del Poder Judicial, copia todo el reporte (Ctrl+A, Ctrl+C) y pégalo con «Importar desde CEJ».</Note>}
    </Card>
    <JudicialImportDialog open={open} c={c} onClose={() => setOpen(false)} onSaved={onSaved} />
  </>;
}

export function JudicialImportDialog({open, c, onClose, onSaved}: { open: boolean; c: CaseView; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState<JudicialDraft | null>(null);
  const close = () => { setDraft(null); onClose(); };
  return <FormDialog wide title={draft ? 'Revisar datos leídos' : 'Importar desde CEJ'} open={open} onClose={close} submitLabel={draft ? 'Importar' : 'Leer datos'} onSubmit={async f => {
    if (!draft) {
      const text = String(f.get('text') ?? '');
      if (text.trim().length < 20) throw new Error('Pega el texto completo del reporte.');
      setDraft(await api.post<JudicialDraft>(`/cases/${c.id}/judicial/extract`, {source: 'text', text}));
      return false;
    }
    const fields: JudicialFields = {};
    for (const [k] of judicialLabels) { const v = String(f.get('f_' + k) ?? '').trim(); if (v) fields[k] = v; }
    const parties = draft.parties.filter((_, i) => f.get('p_' + i) === 'on');
    const actions = draft.actions.filter((a, i) => !a.exists && f.get('a_' + i) === 'on').map(({exists, key, ...a}) => a);
    const r = await api.post<JudicialImportResult>(`/cases/${c.id}/judicial/import`, {source: draft.source, fields, parties, actions, reason: String(f.get('reason') ?? '').trim() || undefined, version: c.version});
    toast(`Datos judiciales actualizados${r.createdActivities ? ` · ${r.createdActivities} actuación(es) nueva(s)` : ''}`);
    setDraft(null); onSaved();
  }}>
    {!draft ? <>
      <ol className="steps">
        <li>Abre el expediente en la CEJ del Poder Judicial y resuelve su verificación como siempre.</li>
        <li>En el reporte, selecciona todo (Ctrl+A) y copia (Ctrl+C).</li>
        <li>Pégalo aquí (Ctrl+V). Nada se guarda hasta que revises y confirmes.</li>
      </ol>
      <div className="field"><label htmlFor="cej-text">Texto del reporte</label><textarea id="cej-text" name="text" required rows={12} maxLength={200000} placeholder="Expediente N°: 00123-2024-0-1801-JR-CI-01&#10;Órgano Jurisdiccional: …" /></div>
      <Note>También sirve el texto de una cédula o resolución. Las casillas se reconocen igual en todos los casos, con el mismo formato.</Note>
    </> : <>
      {draft.warnings.map((w, i) => <Note key={i}>⚠ {w}</Note>)}
      <h3>Ficha</h3>
      <div className="form-grid">{judicialLabels.map(([k, l]) => <Field key={k} label={l} name={'f_' + k} type={dateKeys.has(k) ? 'date' : 'text'} defaultValue={draft.fields[k] ?? ''} className={k === 'sumilla' ? 'span-all' : ''} maxLength={2000} />)}</div>
      <h3>Partes procesales ({draft.parties.length})</h3>
      {draft.parties.length ? draft.parties.map((p, i) => <label className="check" key={i}><input type="checkbox" name={'p_' + i} defaultChecked /><Tag tone="blue">{roleText(p.rol)}</Tag> {p.nombre}</label>) : <Note>No se encontraron partes.</Note>}
      <h3>Seguimiento ({draft.actions.length})</h3>
      {draft.actions.length ? <div className="judicial-actions">{draft.actions.map((a, i) => <label className="check" key={a.key}>
        <input type="checkbox" name={'a_' + i} defaultChecked={!a.exists} disabled={a.exists} />
        <span><b>{fmtDate(a.fecha)}{a.hora ? ' ' + a.hora : ''} · {actionTitle(a)}</b>{a.exists && <> <Tag>Ya registrada</Tag></>}{a.sumilla && <small>{a.sumilla}</small>}</span>
      </label>)}</div> : <Note>No se encontraron movimientos con fecha.</Note>}
      <Note>Lo marcado se guarda como actuaciones del expediente. Al volver a importar, los movimientos ya registrados no se duplican.</Note>
      <Reason optional />
    </>}
  </FormDialog>;
}
