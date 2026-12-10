import {useState} from 'react';
import {all, api} from '../api/client';
import type {Role, UserView} from '../api/types';
import {useSession} from '../auth/session';
import {roleLabel} from '../labels';
import {Async, Button, Card, Empty, Field, FormDialog, Note, Page, Reason, Select, Tag, invalid, useLoad, useToast} from '../ui';

export interface AccountView { user: UserView; accessLink?: string; linkStatus: 'created' | 'not_configured' }
const redirectTo = () => window.location.origin + '/';
const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Muestra el enlace de un solo uso para que la persona cree su contraseña. No se guarda en ningún lado. */
export function LinkDialog({account, onClose}: { account: AccountView | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const a = account, link = a?.accessLink ?? '';
  const message = a ? `Hola ${a.user.name}: este es tu enlace para crear tu contraseña de LeixDei (sirve una sola vez): ${link}` : '';
  return <FormDialog wide title={a?.linkStatus === 'created' ? 'Enlace de acceso listo' : 'Cuenta creada'} open={!!a} onClose={() => { setCopied(false); onClose(); }} submitLabel="Listo" onSubmit={async () => undefined}>
    {a && (a.linkStatus === 'created' ? <>
      <p>Envía este enlace a <b>{a.user.name}</b> ({a.user.email}) por correo o WhatsApp. Al abrirlo creará su contraseña{a.user.role === 'client' ? '' : ' y luego activará la verificación en dos pasos'}.</p>
      <div className="access-link"><code>{link}</code></div>
      <div className="actions">
        <Button onClick={() => { void navigator.clipboard?.writeText(message).then(() => setCopied(true)); }}>{copied ? 'Mensaje copiado' : 'Copiar mensaje con el enlace'}</Button>
        <a className="button secondary" href={`mailto:${a.user.email}?subject=${encodeURIComponent('Tu acceso a LeixDei')}&body=${encodeURIComponent(message)}`}>Abrir en el correo</a>
        <a className="button secondary" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">Enviar por WhatsApp</a>
      </div>
      <Note>El enlace vale una sola vez y vence en 24 horas. Si vence, genera uno nuevo desde «Enlace de acceso».</Note>
    </> : <Note>La cuenta quedó habilitada, pero el servidor aún no tiene la clave de Supabase para generar enlaces. Crea el acceso desde Supabase (Authentication → Users → Invite) con el mismo correo.</Note>)}
  </FormDialog>;
}

const roles: Role[] = ['lawyer', 'assistant', 'manager', 'superadmin'];

export function StaffAdminPage() {
  const {me, reloadStaff} = useSession();
  const toast = useToast();
  const data = useLoad(s => all<UserView>('/users', 10, s), []);
  const [creating, setCreating] = useState(false);
  const [link, setLink] = useState<AccountView | null>(null);
  const [editing, setEditing] = useState<UserView | null>(null);
  const [toggling, setToggling] = useState<UserView | null>(null);
  const [closing, setClosing] = useState<UserView | null>(null);
  const done = () => { data.reload(); reloadStaff?.(); };
  const fail = (e: unknown) => toast((e as Error).message);

  return <Page eyebrow="ADMINISTRACIÓN" title="Personal del estudio" description="Agrega personas, cambia su perfil o desactiva su acceso. Las cuentas de clientes se gestionan desde la ficha de cada cliente."
    actions={<Button onClick={() => setCreating(true)}>Agregar persona</Button>}>
    <Async state={data} loadingText="Cargando personal…">{users => {
      const staff = users.filter(u => u.role !== 'client'), clients = users.filter(u => u.role === 'client');
      return <>
        <Card title="Personal">{staff.length ? staff.map(u => <div className="list-item" key={u.id}>
          <div className="grow"><b>{u.name}{u.id === me?.user.id ? ' (tú)' : ''}</b>
            <div className="tags"><Tag tone="blue">{roleLabel[u.role]}</Tag>{!u.active && <Tag tone="red">Desactivada</Tag>}</div>
            <small>{u.email}</small></div>
          <div className="actions">
            {u.active && <Button secondary label={'Enlace de acceso para ' + u.name} onClick={() => api.post<AccountView>(`/users/${u.id}/access-link`, {redirectTo: redirectTo()}).then(setLink, fail)}>Enlace de acceso</Button>}
            {u.id !== me?.user.id && <Button secondary label={'Cambiar perfil de ' + u.name} onClick={() => setEditing(u)}>Cambiar perfil</Button>}
            {u.id !== me?.user.id && u.active && <Button secondary label={'Cerrar sesiones de ' + u.name} onClick={() => setClosing(u)}>Cerrar sesiones</Button>}
            {u.id !== me?.user.id && <Button secondary label={(u.active ? 'Desactivar ' : 'Reactivar ') + u.name} onClick={() => setToggling(u)}>{u.active ? 'Desactivar' : 'Reactivar'}</Button>}
          </div>
        </div>) : <Empty title="Sin personal">Agrega a las personas del estudio.</Empty>}</Card>
        {clients.length > 0 && <Card title={<>Cuentas de clientes <small className="cost-count">{clients.length}</small></>}>
          <Note>Se gestionan desde la ficha de cada cliente («Acceso al portal»).</Note>
          {clients.map(u => <div className="list-item" key={u.id}><div className="grow"><b>{u.name}</b><small>{u.email}{u.active ? '' : ' · desactivada'}</small></div></div>)}
        </Card>}
      </>;
    }}</Async>

    <FormDialog title="Agregar persona" open={creating} onClose={() => setCreating(false)} submitLabel="Agregar y generar enlace" onSubmit={async f => {
      const a = await api.post<AccountView>('/users', {name: text(f, 'name') || invalid('Indica el nombre.'), email: text(f, 'email') || invalid('Indica el correo.'), role: text(f, 'role'), redirectTo: redirectTo()});
      toast('Persona agregada'); done(); setLink(a);
    }}>
      <Field label="Nombre y apellido" name="name" required maxLength={120} />
      <div className="form-grid">
        <Field label="Correo" name="email" type="email" required />
        <Select label="Perfil" name="role" defaultValue="lawyer">{roles.map(r => <option key={r} value={r}>{roleLabel[r]}</option>)}</Select>
      </div>
      <Note>Abogado: lleva casos y expedientes. Asistente: apoya sin decidir ni ver finanzas. Gerente: ve todo el estudio y sus finanzas. Superadmin: además administra el personal.</Note>
    </FormDialog>
    <LinkDialog account={link} onClose={() => setLink(null)} />

    <FormDialog title={'Cambiar perfil · ' + (editing?.name ?? '')} open={!!editing} onClose={() => setEditing(null)} submitLabel="Cambiar perfil" onSubmit={async f => {
      await api.patch(`/users/${editing!.id}`, {role: text(f, 'role'), reason: text(f, 'reason') || 'Cambio de perfil', version: editing!.version}); toast('Perfil actualizado: la persona debe volver a entrar'); done();
    }}>
      <Select label="Nuevo perfil" name="role" defaultValue={editing?.role}>{roles.map(r => <option key={r} value={r}>{roleLabel[r]}</option>)}</Select>
      <Reason optional />
      <Note>Al cambiar el perfil se cierran sus sesiones y se ajustan sus permisos en los expedientes.</Note>
    </FormDialog>
    <FormDialog title={(toggling?.active ? 'Desactivar · ' : 'Reactivar · ') + (toggling?.name ?? '')} open={!!toggling} onClose={() => setToggling(null)} submitLabel={toggling?.active ? 'Desactivar' : 'Reactivar'} onSubmit={async f => {
      await api.patch(`/users/${toggling!.id}`, {active: !toggling!.active, reason: text(f, 'reason') || (toggling!.active ? 'Desactivación' : 'Reactivación'), version: toggling!.version});
      toast(toggling!.active ? 'Cuenta desactivada' : 'Cuenta reactivada'); done();
    }}>
      {toggling?.active && <Note>La persona sale del sistema de inmediato. Sus expedientes, plazos y casillas siguen a cargo de su responsable; reasígnalos si hace falta.</Note>}
      <Reason optional />
    </FormDialog>
    <FormDialog title={'Cerrar sesiones · ' + (closing?.name ?? '')} open={!!closing} onClose={() => setClosing(null)} submitLabel="Cerrar sesiones" onSubmit={async f => {
      await api.post(`/users/${closing!.id}/revoke-sessions`, {reason: text(f, 'reason'), version: closing!.version}); toast('Sesiones cerradas'); done();
    }}>
      <p>Útil si perdió el celular o dejó la sesión abierta en otro equipo.</p>
      <Reason />
    </FormDialog>
  </Page>;
}

/** Ficha del cliente: cuentas con acceso al portal. */
export function ClientPortalCard({clientId, clientName}: { clientId: string; clientName: string }) {
  const toast = useToast();
  const data = useLoad(s => all<UserView>(`/clients/${clientId}/accounts`, 5, s), [clientId]);
  const [creating, setCreating] = useState(false);
  const [link, setLink] = useState<AccountView | null>(null);
  return <Card title="Acceso al portal" action={<Button secondary onClick={() => setCreating(true)}>Dar acceso al portal</Button>}>
    <Async state={data} loadingText="Cargando accesos…">{accounts => accounts.length ? <>{accounts.map(u => <div className="list-item" key={u.id}>
      <div className="grow"><b>{u.name}</b><div className="tags">{!u.active && <Tag tone="red">Desactivada</Tag>}</div><small>{u.email}</small></div>
      {u.active && <Button secondary label={'Enlace de acceso para ' + u.name} onClick={() => api.post<AccountView>(`/users/${u.id}/access-link`, {redirectTo: redirectTo()}).then(setLink, e => toast((e as Error).message))}>Enlace de acceso</Button>}
    </div>)}</> : <Note>Nadie de {clientName} tiene acceso todavía. Con acceso, el cliente ve sus expedientes activos y solo lo que el estudio le publique.</Note>}</Async>
    <FormDialog title="Dar acceso al portal" open={creating} onClose={() => setCreating(false)} submitLabel="Dar acceso y generar enlace" onSubmit={async f => {
      const a = await api.post<AccountView>('/users', {name: text(f, 'name') || invalid('Indica el nombre.'), email: text(f, 'email') || invalid('Indica el correo.'), role: 'client', clientId, redirectTo: redirectTo()});
      toast('Acceso creado'); data.reload(); setLink(a);
    }}>
      <Field label="Nombre de la persona" name="name" required maxLength={120} hint={'Quien verá el portal por ' + clientName} />
      <Field label="Correo" name="email" type="email" required />
    </FormDialog>
    <LinkDialog account={link} onClose={() => setLink(null)} />
  </Card>;
}
