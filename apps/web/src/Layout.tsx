import {useEffect, useState} from 'react';
import {NavLink, Outlet, useLocation} from 'react-router-dom';
import {useSession} from './auth/session';
import {initials, roleLabel} from './labels';
import {QuickViewProvider} from './QuickView';

interface Item { to: string; label: string }
interface Group { label: string; items: Item[] }

export function Layout() {
  const {me, logout} = useSession();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => { setOpen(false); document.getElementById('content')?.focus({preventScroll: true}); }, [location.pathname]);
  if (!me) return null;
  const internal = me.user.role !== 'client';
  // Solo se muestran las secciones que ya trabajan con datos reales del estudio.
  const groups: Group[] = internal
    ? [...(me.user.role === 'manager' || me.user.role === 'superadmin' ? [{label: 'Propietario', items: [{to: '/agente', label: 'Agente de voz'}, {to: '/agente/uso', label: 'Uso del agente'}]}] : []),
       {label: 'Trabajo diario', items: [{to: '/agenda', label: 'Agenda'}, {to: '/casillas', label: 'Casillas electrónicas'}, {to: '/conectar-claude', label: 'Conectar Claude'}]},
       {label: 'Cartera', items: [{to: '/clientes', label: 'Clientes'}, {to: '/casos', label: 'Casos'}, {to: '/expedientes', label: 'Expedientes'}]},
       ...(me.user.role === 'manager' || me.user.role === 'superadmin' ? [{label: 'Finanzas', items: [{to: '/finanzas', label: 'Resumen'}, {to: '/cobranza', label: 'Cobranza'}]}] : []),
       ...(me.user.role === 'superadmin' ? [{label: 'Administración', items: [{to: '/personal', label: 'Personal'}]}] : [])]
    : [{label: 'Mi portal', items: [{to: '/portal', label: 'Mis expedientes'}]}];
  const section = groups.flatMap(g => g.items).filter(i => location.pathname.startsWith(i.to)).sort((a, b) => b.to.length - a.to.length)[0]?.label ?? 'Inicio';

  return <>
    <a className="skip" href="#content">Saltar al contenido</a>
    <aside className={'sidebar' + (open ? ' open' : '')} id="sidebar">
      <NavLink className="brand" to="/"><span className="brand-icon">L</span><span>LeixDei<small>ESTUDIO JURÍDICO</small></span></NavLink>
      <nav aria-label="Navegación principal">
        {groups.map(g => <div className="nav-section primary" key={g.label}>
          <div className="nav-group-label">{g.label}</div>
          {g.items.map(i => <NavLink key={i.to} to={i.to} end={i.to === '/agente'} className={({isActive}) => 'nav' + (isActive ? ' active' : '')}>{i.label}</NavLink>)}
        </div>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="profile static"><span className="avatar tan" aria-hidden="true">{initials(me.user.name)}</span><span className="grow"><b>{me.user.name}</b><small>{roleLabel[me.user.role]}</small></span></div>
        <button className="button secondary logout" onClick={logout}>Cerrar sesión</button>
      </div>
    </aside>
    {open && <div className="sidebar-backdrop" onClick={() => setOpen(false)} />}
    <main>
      <header>
        <button className="icon-btn menu-toggle" aria-label={open ? 'Cerrar menú' : 'Abrir menú'} aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen(o => !o)}>☰</button>
        <div className="crumb">LeixDei <span>/</span><b>{section}</b></div>
        <div className="head-actions"><span className="today">America/Lima · PEN</span></div>
      </header>
      <div id="content" tabIndex={-1}>{internal ? <QuickViewProvider><Outlet /></QuickViewProvider> : <Outlet />}</div>
    </main>
  </>;
}
