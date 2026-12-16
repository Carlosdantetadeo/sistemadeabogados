import {useEffect, useRef, useState} from 'react';
import {api} from '../api/client';
import type {DocumentView, OCRJobView} from '../api/types';
import {Button, FormDialog, Loading, Note, Tag} from '../ui';

/** Documentos que el motor OCR puede leer. */
export const ocrReadable = (d: DocumentView) => !!d.currentVersionId && ['application/pdf', 'image/jpeg', 'image/png'].includes(d.mime ?? '');

/** Texto del botón de OCR según el estado de la lectura del documento. */
export function ocrAction(d: DocumentView) {
  switch (d.ocrStatus) {
    case 'queued': case 'processing': return 'Leyendo texto…';
    case 'needs_review': return 'Revisar texto';
    case 'reviewed': return 'Ver texto';
    default: return 'Leer texto (OCR)';
  }
}

const failure: Record<string, string> = {
  OCR_ENGINE_FAILED: 'El motor no pudo leer el documento. Revisa que el escaneo se vea bien y vuelve a intentarlo.',
  OCR_TIMEOUT: 'La lectura tardó demasiado. Vuelve a intentarlo; si el documento es muy grande, divídelo.',
  OCR_OPERATION_EXPIRED: 'La lectura venció antes de terminar. Vuelve a intentarlo.',
  OCR_TOO_MANY_PAGES: 'El documento tiene demasiadas páginas para una sola lectura. Divídelo en partes.',
  OCR_RESULT_EMPTY: 'No se encontró texto en el documento.',
};

/** Paso 1: confirmar el envío al motor OCR (el archivo sale del sistema para leerlo). */
export function OcrStartDialog({doc, onClose, onStarted}: { doc: DocumentView | null; onClose: () => void; onStarted: (jobId: string) => void }) {
  return <FormDialog title="Leer el texto del documento" open={!!doc} onClose={onClose} submitLabel="Enviar a leer" onSubmit={async () => {
    const job = await api.post<OCRJobView>(`/versions/${doc!.currentVersionId}/ocr-jobs`, {language: 'es', confirmedSourceVersion: true});
    onStarted(job.id);
  }}>
    {doc && <>
      <p>Se leerá el texto de <b>«{doc.title}»</b> para poder buscarlo, copiarlo y usarlo en la ficha judicial.</p>
      <ul className="consent-list">
        <li>El archivo se envía a <b>Microsoft Azure</b> (servicio de lectura de documentos) solo para leerlo; Azure no lo guarda.</li>
        <li>Se cobra por página leída. Cada documento se lee una sola vez.</li>
        <li>El texto leído queda en LeixDei, con los mismos permisos del documento, y conviene revisarlo contra el original.</li>
      </ul>
      <label className="check"><input type="checkbox" required />Confirmo que se puede enviar este documento a leer</label>
    </>}
  </FormDialog>;
}

/** Paso 2: esperar la lectura y revisar el texto por página (de diez en diez). */
export function OcrDialog({jobId, title, onClose, onChanged}: { jobId: string | null; title: string; onClose: () => void; onChanged: () => void }) {
  const [page, setPage] = useState(1);
  const [job, setJob] = useState<OCRJobView | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const lastStatus = useRef('');
  useEffect(() => { setPage(1); setJob(null); setError(''); lastStatus.current = ''; }, [jobId]);
  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    api.get<OCRJobView>(`/ocr-jobs/${jobId}?page=${page}`).then(j => {
      if (!alive) return;
      setJob(j);
      if (lastStatus.current !== j.status) { if (lastStatus.current) onChanged(); lastStatus.current = j.status; }
    }, e => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [jobId, page, tick]);
  const working = !job || job.status === 'queued' || job.status === 'processing';
  useEffect(() => {
    if (!jobId || !job || !working || error) return;
    const t = setTimeout(() => setTick(n => n + 1), 4000);
    return () => clearTimeout(t);
  }, [jobId, job, working, error]);
  const ready = job && (job.status === 'needs_review' || job.status === 'reviewed');
  const allText = ready ? job.pages.map(p => `— Página ${p.page} —\n${p.reviewedText ?? p.rawText}`).join('\n\n') : '';

  return <FormDialog wide title={'Texto de «' + title + '»'} open={!!jobId} onClose={onClose} submitLabel={ready ? 'Guardar revisión' : 'Cerrar'} onSubmit={async f => {
    if (!ready) return;
    const pages = job.pages.map(p => ({page: p.page, text: String(f.get('page_' + p.page) ?? '')}));
    const updated = await api.post<OCRJobView>(`/ocr-jobs/${job.id}/review`, {sourceVersionId: job.sourceVersionId, revision: job.revision, pages, reason: String(f.get('reason') ?? '').trim() || 'Revisión del texto OCR', confirmedAgainstOriginal: true});
    setJob(updated); onChanged();
    if (job.nextPage) { setPage(job.nextPage); return false; }
  }}>
    {error && <Note>{error}</Note>}
    {!error && working && <Loading text="Leyendo el documento… Con documentos grandes puede tardar unos minutos; puedes cerrar y volver después." />}
    {job?.status === 'failed' && <Note>{failure[job.errorCode ?? ''] ?? 'No se pudo leer el documento.'} Para reintentar, cierra y pulsa otra vez «Leer texto (OCR)».</Note>}
    {ready && <>
      <div className="ocr-head">
        <span>{job.status === 'reviewed' ? <Tag>Revisado</Tag> : <Tag tone="gold">Por revisar</Tag>} Páginas {job.pages[0]?.page}–{job.pages[job.pages.length - 1]?.page}</span>
        <Button secondary onClick={() => navigator.clipboard?.writeText(allText)}>Copiar texto de estas páginas</Button>
      </div>
      {job.pages.map(p => <div className="field ocr-page" key={job.id + ':' + job.revision + ':' + p.page}>
        <label htmlFor={'ocr-' + p.page}>Página {p.page}{p.confidence !== undefined && <> · {p.confidence < .8 ? <Tag tone="gold">Lectura dudosa ({Math.round(p.confidence * 100)} %)</Tag> : <small>lectura {Math.round(p.confidence * 100)} %</small>}</>}{p.reviewedText !== undefined && <> · <small>corregida</small></>}</label>
        <textarea id={'ocr-' + p.page} name={'page_' + p.page} rows={8} maxLength={50000} defaultValue={p.reviewedText ?? p.rawText} />
      </div>)}
      <div className="field"><label htmlFor="ocr-reason">Motivo de la revisión (opcional)</label><input id="ocr-reason" name="reason" maxLength={200} placeholder="Comparado con el original" /></div>
      <label className="check"><input type="checkbox" required />Comparé el texto de estas páginas con el documento original</label>
      <div className="pager-row">
        <Button secondary disabled={page === 1} onClick={() => setPage(p => p - 1)}>Páginas anteriores</Button>
        <Button secondary disabled={!job.nextPage} onClick={() => setPage(job.nextPage!)}>Páginas siguientes</Button>
      </div>
      <Note>El texto original del motor se conserva; cada corrección queda registrada con su autor.</Note>
    </>}
  </FormDialog>;
}
