import {useState} from 'react';
import {all, api, download, putFile, saveBlob} from '../api/client';
import type {DocumentVersionView, DocumentView, UploadView} from '../api/types';
import {useSession} from '../auth/session';
import {fmtDateTime, isDirection} from '../labels';
import {Async, Button, Card, Empty, Field, FormDialog, Note, Select, Tag, invalid, useLoad, useToast} from '../ui';
import {PublicationsCard, PublishDialog} from './Portal';
import {OcrDialog, OcrStartDialog, ocrAction, ocrReadable} from './Ocr';

const MB = 1024 * 1024;
const formats: Record<string, {mime: string; max: number; label: string}> = {
  pdf: {mime: 'application/pdf', max: 50, label: 'PDF'},
  jpg: {mime: 'image/jpeg', max: 25, label: 'Imagen'}, jpeg: {mime: 'image/jpeg', max: 25, label: 'Imagen'}, png: {mime: 'image/png', max: 25, label: 'Imagen'},
  docx: {mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', max: 25, label: 'Word'},
};
const extOf = (mime?: string) => Object.entries(formats).find(([, f]) => f.mime === mime)?.[0] ?? '';
export const kindLabel = (mime?: string) => formats[extOf(mime)]?.label ?? 'Archivo';
export const fmtSize = (n?: number) => n === undefined ? '' : n < MB ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / MB).toFixed(1).replace('.', ',') + ' MB';
const fileName = (title: string, mime?: string) => { const ext = extOf(mime); return ext && !title.toLowerCase().endsWith('.' + ext) ? `${title}.${ext === 'jpeg' ? 'jpg' : ext}` : title; };
const PREVIEW_LIMIT = 15 * MB;

/** Documentos disponibles del expediente (los que la persona puede ver). */
export function useCaseDocuments(caseId: string) {
  return useLoad(s => all<DocumentView>(`/cases/${caseId}/documents`, 20, s), [caseId]);
}

export async function downloadVersion(versionId: string, title: string, mime?: string) {
  saveBlob(await download(`/versions/${versionId}/download`), fileName(title, mime));
}

interface Pending { upload: UploadView; file: File; title: string; existing?: DocumentView; previewUrl?: string; previewMime?: string }

export function DocumentsTab({caseId}: { caseId: string }) {
  const {me, staffName} = useSession();
  const toast = useToast();
  const data = useCaseDocuments(caseId);
  const [uploadFor, setUploadFor] = useState<null | 'new' | DocumentView>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [progress, setProgress] = useState('');
  const [versionsOf, setVersionsOf] = useState<DocumentView | null>(null);
  const [publishing, setPublishing] = useState<DocumentView | null>(null);
  const [published, setPublished] = useState(0);
  const [ocrStart, setOcrStart] = useState<DocumentView | null>(null);
  const [ocrView, setOcrView] = useState<{jobId: string; title: string} | null>(null);
  const openOcr = (d: DocumentView) => d.ocrJobId && d.ocrStatus !== 'failed' ? setOcrView({jobId: d.ocrJobId, title: d.title}) : setOcrStart(d);
  const existing = typeof uploadFor === 'object' && uploadFor ? uploadFor : undefined;
  const canReview = me?.user.role !== 'assistant';
  const fail = (e: unknown) => toast((e as Error).message);
  const closePending = () => { if (pending?.previewUrl) URL.revokeObjectURL(pending.previewUrl); setPending(null); };

  return <>
    <Card title="Documentos" action={<Button onClick={() => setUploadFor('new')}>Subir documento</Button>}>
      <Async state={data} loadingText="Cargando documentos…">{docs => docs.length ? docs.map(d => <div className="list-item doc-item" key={d.id}>
        <div className={'doc-icon kind-' + extOf(d.mime)} aria-hidden="true">{kindLabel(d.mime).slice(0, 4).toUpperCase()}</div>
        <div className="grow"><b>{d.title}</b>
          <div className="tags">
            {d.sequence && d.sequence > 1 && <Tag tone="blue">Versión {d.sequence}</Tag>}
            {d.classification === 'financial' && <Tag tone="gold">Económico</Tag>}
            {d.reviewStatus === 'pending' && <Tag tone="gold">Por revisar</Tag>}
            {(d.ocrStatus === 'queued' || d.ocrStatus === 'processing') && <Tag tone="blue">Leyendo texto</Tag>}
            {d.ocrStatus === 'needs_review' && <Tag tone="gold">Texto por revisar</Tag>}
            {d.ocrStatus === 'reviewed' && <Tag>Texto revisado</Tag>}
            {d.ocrStatus === 'failed' && <Tag tone="red">Lectura fallida</Tag>}
          </div>
          <small>{kindLabel(d.mime)} · {fmtSize(d.sizeBytes)}{d.updatedAt ? ' · ' + fmtDateTime(d.updatedAt) : ''}{d.authorId ? ' · ' + staffName(d.authorId) : ''}</small></div>
        <div className="actions">
          {d.currentVersionId && <Button onClick={() => downloadVersion(d.currentVersionId!, d.title, d.mime).catch(fail)} label={'Descargar ' + d.title}>Descargar</Button>}
          {d.reviewStatus === 'pending' && canReview && <Button secondary label={'Marcar revisado ' + d.title} onClick={() => api.post(`/versions/${d.currentVersionId}/review`, {reason: 'Revisión del documento', version: d.sequence}).then(() => { toast('Documento revisado'); data.reload(); }, fail)}>Marcar revisado</Button>}
          {canReview && d.classification === 'operational' && d.reviewStatus === 'reviewed' && <Button secondary label={'Publicar al cliente ' + d.title} onClick={() => setPublishing(d)}>Publicar al cliente</Button>}
          {ocrReadable(d) && <Button secondary label={ocrAction(d) + ' de ' + d.title} onClick={() => openOcr(d)}>{ocrAction(d)}</Button>}
          <Button secondary label={'Nueva versión de ' + d.title} onClick={() => setUploadFor(d)}>Nueva versión</Button>
          {d.sequence && d.sequence > 1 && <Button secondary label={'Versiones de ' + d.title} onClick={() => setVersionsOf(d)}>Versiones</Button>}
        </div>
      </div>) : <Empty title="Sin documentos">Sube escritos, resoluciones, anexos o fotos. Se guardan en un almacenamiento privado y se revisa que no traigan contenido peligroso.</Empty>}</Async>
      <Note>Formatos: PDF (hasta 50 MB; escanea en blanco y negro o grises a 200–300 dpi y entra un expediente completo), JPG o PNG y Word .docx (hasta 25 MB). Los PDF con JavaScript, acciones automáticas o archivos incrustados y los Word con macros se rechazan.</Note>
    </Card>

    <FormDialog title={existing ? 'Nueva versión de ' + existing.title : 'Subir documento'} open={uploadFor !== null} onClose={() => { setUploadFor(null); setProgress(''); }} submitLabel="Subir y revisar" onSubmit={async f => {
      const file = f.get('file') as File | null;
      if (!file || !file.size) invalid('Elige un archivo.');
      const ext = file!.name.split('.').pop()!.toLowerCase(), fmt = formats[ext];
      if (!fmt) invalid('Formato no admitido: usa PDF, JPG, PNG o Word (.docx).');
      if (file!.size > fmt.max * MB) invalid(`El archivo supera el máximo de ${fmt.max} MB para ${fmt.label}.`);
      const financial = existing ? existing.classification === 'financial' : f.get('financial') === 'on';
      const title = String(f.get('title') ?? '').trim() || existing?.title || file!.name.replace(/\.[^.]+$/, '');
      setProgress('Preparando la carga…');
      try {
        const up = await api.post<UploadView>(existing ? `/documents/${existing.id}/versions` : `/cases/${caseId}/uploads`,
          {title, filename: file!.name, mime: fmt.mime, sizeBytes: file!.size, classification: financial ? 'financial' : 'operational', economicDeclaration: financial});
        setProgress('Enviando el archivo…'); await putFile(up.upload!, file!);
        setProgress('Revisando el archivo…'); const done = await api.post<UploadView>(`/uploads/${up.id}/complete`, {version: up.version});
        let previewUrl: string | undefined, previewMime: string | undefined;
        if (done.previewAvailable && file!.size <= PREVIEW_LIMIT) {
          setProgress('Cargando la vista previa…');
          const blob = await download(`/uploads/${up.id}/preview`); previewUrl = URL.createObjectURL(blob); previewMime = blob.type;
        }
        setPending({upload: done, file: file!, title, existing, previewUrl, previewMime});
      } finally { setProgress(''); }
    }}>
      <div className="field"><label htmlFor="doc-file">Archivo</label><input id="doc-file" name="file" type="file" required accept=".pdf,.jpg,.jpeg,.png,.docx" /></div>
      {!existing && <Field label="Nombre del documento (opcional)" name="title" maxLength={200} hint="Si lo dejas vacío se usa el nombre del archivo." />}
      {!existing && isDirection(me?.user.role) && <label className="check"><input type="checkbox" name="financial" />Contiene información económica (honorarios, pagos, facturas): solo la ve quien tiene permiso económico</label>}
      {progress && <p className="progress" role="status">{progress}</p>}
    </FormDialog>

    <FormDialog wide title="Revisa antes de incorporar" open={!!pending} onClose={closePending} submitLabel="Incorporar al expediente" onSubmit={async () => {
      const p = pending!;
      await api.post(`/uploads/${p.upload.id}/confirm`, {uploadId: p.upload.id, sha256: p.upload.sha256, confirmedFileAndDestination: true, version: p.upload.version});
      toast(p.existing ? 'Nueva versión incorporada' : 'Documento incorporado'); closePending(); data.reload();
    }}>
      {pending && <>
        <dl className="doc-summary">
          <div><dt>Documento</dt><dd>{pending.title}</dd></div>
          <div><dt>Archivo</dt><dd>{pending.file.name} · {fmtSize(pending.file.size)}</dd></div>
          <div><dt>Destino</dt><dd>{pending.existing ? `Nueva versión de «${pending.existing.title}»` : 'Este expediente'}</dd></div>
          <div><dt>Revisión</dt><dd>Sin contenido activo · huella {pending.upload.sha256?.slice(0, 12)}…</dd></div>
        </dl>
        {pending.previewUrl && pending.previewMime?.startsWith('image/') && <img className="doc-preview" src={pending.previewUrl} alt={'Vista previa de ' + pending.title} />}
        {pending.previewUrl && pending.previewMime === 'application/pdf' && <iframe className="doc-preview" src={pending.previewUrl} title={'Vista previa de ' + pending.title} />}
        {pending.previewUrl && <a className="link-button" href={pending.previewUrl} download={pending.file.name}>Descargar la copia guardada para revisarla</a>}
        {!pending.upload.previewAvailable && <Note>Los documentos Word no tienen vista previa: confirma el nombre y el tamaño del archivo.</Note>}
        {pending.upload.previewAvailable && !pending.previewUrl && <Note>El archivo es grande: la vista previa no se carga automáticamente. Puedes revisarlo después de incorporarlo, con «Descargar».</Note>}
        <label className="check"><input type="checkbox" required />Revisé el archivo y el destino es el correcto</label>
      </>}
    </FormDialog>

    <OcrStartDialog doc={ocrStart} onClose={() => setOcrStart(null)} onStarted={jobId => { const d = ocrStart!; setOcrStart(null); data.reload(); setOcrView({jobId, title: d.title}); }} />
    <OcrDialog jobId={ocrView?.jobId ?? null} title={ocrView?.title ?? ''} onClose={() => setOcrView(null)} onChanged={data.reload} />
    {versionsOf && <VersionsDialog doc={versionsOf} onClose={() => setVersionsOf(null)} />}
    <PublishDialog caseId={caseId} target={publishing ? {kind: 'document', doc: publishing} : null} onClose={() => setPublishing(null)} onDone={() => setPublished(n => n + 1)} />
    <PublicationsCard caseId={caseId} reloadKey={published} />
  </>;
}

function VersionsDialog({doc, onClose}: { doc: DocumentView; onClose: () => void }) {
  const {staffName} = useSession();
  const toast = useToast();
  const data = useLoad(s => all<DocumentVersionView>(`/documents/${doc.id}/versions`, 5, s).then(v => v.reverse()), [doc.id]);
  return <FormDialog title={'Versiones de ' + doc.title} open onClose={onClose} submitLabel="Cerrar" onSubmit={async () => undefined}>
    <Async state={data} loadingText="Cargando versiones…">{vs => <>{vs.map(v => <div className="list-item" key={v.id}>
      <div className="grow"><b>Versión {v.sequence}{v.id === doc.currentVersionId ? ' (vigente)' : ''}</b><small>{kindLabel(v.mime)} · {fmtSize(v.sizeBytes)} · {fmtDateTime(v.createdAt)} · {staffName(v.authorId)}</small></div>
      <Button secondary label={'Descargar versión ' + v.sequence} onClick={() => downloadVersion(v.id, `${doc.title} v${v.sequence}`, v.mime).catch(e => toast((e as Error).message))}>Descargar</Button>
    </div>)}</>}</Async>
  </FormDialog>;
}

/** Selector de un documento del expediente para vincularlo a una actuación o notificación. */
export function DocumentSelect({docs, label, name}: { docs: DocumentView[]; label: string; name: string }) {
  const options = docs.filter(d => d.classification === 'operational' && d.currentVersionId);
  if (!options.length) return null;
  return <Select label={label} name={name} defaultValue="">
    <option value="">Ninguno</option>
    {options.map(d => <option key={d.id} value={d.id}>{d.title} · {kindLabel(d.mime)}</option>)}
  </Select>;
}
