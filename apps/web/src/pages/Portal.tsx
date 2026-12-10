import {useState} from 'react';
import {Link, useNavigate, useParams} from 'react-router-dom';
import {all, api} from '../api/client';
import type {DocumentView} from '../api/types';
import {useSession} from '../auth/session';
import {caseStatusLabel, fmtDateTime} from '../labels';
import {downloadVersion} from './Documents';
import {Async, Button, Card, Empty, FormDialog, Note, Page, Tag, invalid, useLoad, useToast} from '../ui';

interface PortalCase { id: string; code: string; publicTitle: string; publicStatus: string; contactName: string }
interface PortalPublication { id: string; title: string; publicText?: string; publishedVersionId?: string; versionSequence?: number; downloadAllowed: boolean; publishedAt: string }
export interface CasePublication {
  id: string; kind: 'activity' | 'document'; title: string; documentId?: string; documentVersionId?: string; versionSequence?: number; revisionId?: string;
  audience: {id: string; name: string}[]; publishedAt: string; revokedAt?: string; version: number;
}

// ---------- Cliente ----------
export function PortalPage() {
  const data = useLoad(s => all<PortalCase>('/portal/cases', 10, s), []);
  return <Page eyebrow="PORTAL DEL CLIENTE" title="Mis expedientes" description="Tus expedientes con el estudio y lo que tu abogado comparta contigo.">
    <Async state={data} loadingText="Cargando tus expedientes…">{cases => cases.length ? <Card>{cases.map(c => <Link className="list-item portal-case" key={c.id} to={'/portal/' + c.id}>
      <div className="grow"><b>{c.publicTitle}</b><div className="tags"><Tag tone="blue">{caseStatusLabel[c.publicStatus as keyof typeof caseStatusLabel] ?? c.publicStatus}</Tag></div>
        <small>{c.code} · a cargo de {c.contactName}</small></div><span aria-hidden="true">›</span>
    </Link>)}</Card> : <Card><Empty title="Aún no hay expedientes">Cuando el estudio active tu expediente lo verás aquí.</Empty></Card>}</Async>
  </Page>;
}

export function PortalCasePage() {
  const {id = ''} = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const data = useLoad(async s => ({c: await api.get<PortalCase>('/portal/cases/' + id, s), items: await all<PortalPublication>(`/portal/cases/${id}/publications`, 10, s)}), [id]);
  return <Async state={data} loadingText="Cargando expediente…">{({c, items}) => <Page eyebrow={'EXPEDIENTE ' + c.code} title={c.publicTitle}
    description={<>Estado: {caseStatusLabel[c.publicStatus as keyof typeof caseStatusLabel] ?? c.publicStatus} · a cargo de {c.contactName}</>} actions={<Button secondary onClick={() => navigate('/portal')}>← Mis expedientes</Button>}>
    <Card title="Novedades y documentos">
      {items.length ? <div className="timeline">{items.map(p => <div className="timeline-item" key={p.id}>
        <b>{p.title}</b>
        {p.publicText && <p className="activity-text">{p.publicText}</p>}
        {p.publishedVersionId && (p.downloadAllowed
          ? <small><button className="link-button" onClick={() => downloadVersion(p.publishedVersionId!, p.title).catch(e => toast((e as Error).message))}>Descargar documento{p.versionSequence && p.versionSequence > 1 ? ` (versión ${p.versionSequence})` : ''}</button></small>
          : <small>Documento disponible para consulta en el estudio.</small>)}
        <small>Publicado {fmtDateTime(p.publishedAt)}</small>
      </div>)}</div> : <Empty title="Todavía no hay publicaciones">Tu abogado compartirá aquí las novedades y documentos del expediente.</Empty>}
    </Card>
    <Note>Si tienes dudas sobre tu expediente, comunícate con {c.contactName}.</Note>
  </Page>}</Async>;
}

// ---------- Estudio: publicar y ver lo publicado ----------
function useAudience(caseId: string) {
  return useLoad(s => all<{id: string; name: string}>(`/cases/${caseId}/portal-audience`, 5, s).catch(() => []), [caseId]);
}

/** Publicar al cliente una actuación (texto) o un documento (versión vigente revisada). */
export function PublishDialog({caseId, target, onClose, onDone}: {
  caseId: string; onClose: () => void; onDone: () => void;
  target: null | {kind: 'activity'; id: string; revisionId: string; version: number; title: string} | {kind: 'document'; doc: DocumentView};
}) {
  const toast = useToast();
  const audience = useAudience(caseId);
  const title = target ? (target.kind === 'activity' ? target.title : target.doc.title) : '';
  return <FormDialog title="Publicar al cliente" open={!!target} onClose={onClose} submitLabel="Publicar" onSubmit={async f => {
    const ids = f.getAll('audience').map(String);
    if (!ids.length) invalid('Elige al menos una persona del cliente.');
    if (target!.kind === 'activity') await api.post(`/activities/${target!.id}/publications`, {revisionId: target!.revisionId, audienceUserIds: ids, confirmed: true, version: target!.version});
    else await api.post(`/documents/${target!.doc.id}/publications`, {documentVersionId: target!.doc.currentVersionId, audienceUserIds: ids, confirmed: true, version: target!.doc.version});
    toast('Publicado al cliente'); onDone();
  }}>
    <p><b>{title}</b></p>
    <Async state={audience} loadingText="Cargando clientes…">{people => people.length ? <fieldset className="audience">
      <legend>¿Quién del cliente lo verá?</legend>
      {people.map(p => <label className="check" key={p.id}><input type="checkbox" name="audience" value={p.id} defaultChecked={people.length === 1} />{p.name}</label>)}
    </fieldset> : <Note>Este cliente todavía no tiene acceso al portal. Gerencia lo habilita en la ficha del cliente («Acceso al portal»).</Note>}</Async>
    <Note>{target?.kind === 'activity' ? 'El cliente verá el título y la descripción tal como están ahora; si luego corriges la actuación, publícala de nuevo.' : 'El cliente verá y podrá descargar esta versión del documento. Si subes una versión nueva, publícala de nuevo.'} Puedes retirarlo cuando quieras.</Note>
  </FormDialog>;
}

export function PublicationsCard({caseId, reloadKey}: { caseId: string; reloadKey?: unknown }) {
  const toast = useToast();
  const {me} = useSession();
  const data = useLoad(s => all<CasePublication>(`/cases/${caseId}/publications`, 5, s), [caseId, reloadKey]);
  const [revoking, setRevoking] = useState<CasePublication | null>(null);
  return <Card title="Publicado al cliente">
    <Async state={data} loadingText="Cargando publicaciones…">{items => items.length ? items.map(p => <div className="list-item" key={p.id}>
      <div className="grow"><b>{p.title}</b>
        <div className="tags"><Tag tone="blue">{p.kind === 'activity' ? 'Actuación' : 'Documento' + (p.versionSequence && p.versionSequence > 1 ? ` v${p.versionSequence}` : '')}</Tag>{p.revokedAt && <Tag>Retirado</Tag>}</div>
        <small>Para {p.audience.map(a => a.name).join(', ')} · {fmtDateTime(p.publishedAt)}{p.revokedAt ? ' · retirado ' + fmtDateTime(p.revokedAt) : ''}</small></div>
      {!p.revokedAt && me?.user.role !== 'assistant' && <Button secondary label={'Retirar ' + p.title} onClick={() => setRevoking(p)}>Retirar</Button>}
    </div>) : <Note>Nada publicado todavía. Usa «Publicar al cliente» en una actuación o en un documento revisado.</Note>}</Async>
    <FormDialog title="Retirar publicación" open={!!revoking} onClose={() => setRevoking(null)} submitLabel="Retirar" onSubmit={async f => {
      await api.post(`/publications/${revoking!.id}/revoke`, {reason: ((r: string) => r.length >= 5 ? r : 'Retiro de la publicación' + (r ? ': ' + r : ''))(String(f.get('reason') ?? '').trim()), version: revoking!.version}); toast('Publicación retirada'); data.reload();
    }}><p>El cliente dejará de verlo de inmediato.</p><div className="field"><label htmlFor="rv-reason">Motivo (opcional)</label><input id="rv-reason" name="reason" maxLength={200} /></div></FormDialog>
  </Card>;
}
