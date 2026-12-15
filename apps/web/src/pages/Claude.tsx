import {useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {api} from '../api/client';
import {fmtDateTime} from '../labels';
import {Async, Button, Card, Empty, Note, Page, useLoad, useToast} from '../ui';

/** Dirección del conector MCP (la API). Se puede cambiar al compilar con VITE_MCP_URL. */
export const MCP_URL = (import.meta.env.VITE_MCP_URL as string | undefined) || 'https://sistemadeabogados-api.vercel.app/mcp';

interface RequestInfo { id: string; clientName: string; redirectHost: string; scope: string; expiresAt: string }
interface Connection { id: string; clientName: string; createdAt: string; lastUsedAt?: string }

export function ClaudePage() {
  const [params] = useSearchParams();
  const solicitud = params.get('solicitud');
  return solicitud ? <Consent id={solicitud} /> : <Connections />;
}

/** Pantalla a la que Claude envía a la persona: decide si le da acceso de solo lectura. */
function Consent({id}: { id: string }) {
  const req = useLoad(s => api.get<RequestInfo>('/auth/mcp/requests/' + encodeURIComponent(id), s), [id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const decide = async (decision: 'approve' | 'deny') => {
    setBusy(true); setError('');
    try { const r = await api.post<{redirect: string}>(`/auth/mcp/requests/${encodeURIComponent(id)}/decision`, {decision}); window.location.assign(r.redirect); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return <Page eyebrow="CONECTOR" title="Conectar Claude" description="Claude pide acceso a LeixDei con tu cuenta.">
    <Async state={req} loadingText="Cargando solicitud…">{r => <Card title={`${r.clientName} quiere conectarse`}>
      <p><b>Qué podrá hacer:</b> {r.scope}</p>
      <ul className="consent-list">
        <li>Verá solo los expedientes a los que tú tienes acceso.</li>
        <li>Nada de honorarios, gastos, cobros ni documentos financieros.</li>
        <li>No puede registrar, editar, presentar, subir ni borrar nada.</li>
        <li>Cada consulta queda en el historial de auditoría. Puedes desconectarlo cuando quieras desde «Conectar Claude».</li>
      </ul>
      <Note>Lo que Claude lea de los expedientes pasa por el servicio de Claude (Anthropic). Conéctalo solo desde la cuenta de Claude del estudio. Volverás a {r.redirectHost}.</Note>
      {error && <p role="alert" className="error-text">{error}</p>}
      <div className="row-actions"><Button disabled={busy} onClick={() => decide('approve')}>{busy ? 'Conectando…' : 'Permitir solo lectura'}</Button><Button secondary disabled={busy} onClick={() => decide('deny')}>Rechazar</Button></div>
    </Card>}</Async>
  </Page>;
}

function Connections() {
  const toast = useToast();
  const data = useLoad(s => api.get<{items: Connection[]}>('/auth/mcp/connections', s).then(r => r.items), []);
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(MCP_URL).then(() => { setCopied(true); toast('Dirección copiada'); }, () => toast('Selecciona la dirección y cópiala'));
  const connected = (data.data?.length ?? 0) > 0;
  return <Page eyebrow="CONECTOR" title="Conectar Claude" description="Pregúntale a Claude por tus expedientes y recibe resúmenes. Solo lectura, con tu suscripción de Claude.">
    <Card title={connected ? 'Claude ya está conectado' : 'Conéctalo en 3 pasos (una sola vez)'}>
      <ol className="connect-steps">
        <li><span className="step-num">1</span><div><b>Copia la dirección de LeixDei</b>
          <div className="copy-row"><input readOnly value={MCP_URL} aria-label="Dirección del conector" onFocus={e => e.currentTarget.select()} /><Button onClick={copy}>{copied ? '✓ Copiada' : 'Copiar dirección'}</Button></div></div></li>
        <li><span className="step-num">2</span><div><b>Agrégala en Claude</b>
          <small>En Claude: <b>Configuración → Conectores → Agregar conector personalizado</b>. Nombre: <b>LeixDei</b>, pega la dirección y pulsa <b>Agregar</b>.</small>
          <a className="button secondary open-claude" href="https://claude.ai/settings/connectors" target="_blank" rel="noopener noreferrer">Abrir conectores de Claude ↗</a></div></li>
        <li><span className="step-num">3</span><div><b>Pulsa «Conectar» en Claude</b>
          <small>Claude te traerá a LeixDei: entra con tu usuario y tu código de verificación, y pulsa <b>Permitir solo lectura</b>. Listo.</small></div></li>
      </ol>
      <div className="try-it"><b>Después, pregúntale a Claude por ejemplo:</b>
        <span>«Resúmeme el expediente 00123-2024-0-1801-JR-CI-01»</span><span>«¿Qué plazos vencen esta semana?»</span><span>«Busca los expedientes de Juan Quispe»</span></div>
      <Note>Claude solo puede <b>leer y resumir</b> lo que tú ya ves en LeixDei. No ve honorarios, gastos ni cobros, y no puede registrar, cambiar, presentar ni borrar nada. Funciona en Claude web, la app de escritorio y el celular (plan Pro o superior).</Note>
    </Card>
    <Card title="Mis conexiones">
      <Async state={data} loadingText="Cargando conexiones…">{items => items.length ? items.map(c => <div className="list-item" key={c.id}>
        <div className="grow"><b>{c.clientName}</b><small>Conectado el {fmtDateTime(c.createdAt)}{c.lastUsedAt ? ` · último uso ${fmtDateTime(c.lastUsedAt)}` : ' · sin uso todavía'}</small></div>
        <Button secondary onClick={async () => { try { await api.post(`/auth/mcp/connections/${c.id}/revoke`, {}); toast('Claude desconectado'); data.reload(); } catch (e) { toast((e as Error).message); } }}>Desconectar</Button>
      </div>) : <Empty title="Sin conexiones">Cuando conectes Claude, aparecerá aquí.</Empty>}</Async>
    </Card>
  </Page>;
}
