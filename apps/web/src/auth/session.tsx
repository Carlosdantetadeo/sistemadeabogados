import {createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode} from 'react';
import {api, onSessionExpired, request} from '../api/client';
import type {SessionView, StaffView} from '../api/types';
import {all} from '../api/client';

interface SessionState {
  me: SessionView | null;
  loading: boolean;
  /** Motivo por el que se volvió a la pantalla de acceso (sesión vencida, cierre). */
  notice: string;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  /** Directorio del personal interno (nombre y perfil), cargado una vez por sesión. */
  staff: StaffView[];
  staffError: string;
  reloadStaff: () => void;
  staffName: (id?: string) => string;
}
const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({children}: { children: ReactNode }) {
  const [me, setMe] = useState<SessionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [staff, setStaff] = useState<StaffView[]>([]);
  const [staffError, setStaffError] = useState('');
  const loadStaff = useCallback(() => {
    setStaffError('');
    all<StaffView>('/staff').then(xs => { setStaff(xs); if (!xs.length) setStaffError('El directorio del personal llegó vacío.'); })
      .catch(e => { setStaff([]); setStaffError((e as Error).message || 'Error desconocido'); });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const s = await api.get<SessionView>('/me');
      setMe(s); setNotice('');
      if (s.user.role !== 'client') loadStaff();
    } catch { setMe(null); }
    finally { setLoading(false); }
  }, [loadStaff]);

  const logout = useCallback(async () => {
    try { await request('/auth/logout', {method: 'POST'}); } catch { /* la sesión puede haber caducado ya */ }
    setMe(null); setStaff([]); setNotice('Cerraste sesión.');
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => onSessionExpired(() => { setMe(prev => { if (prev) setNotice('Tu sesión terminó por inactividad o fue cerrada. Vuelve a entrar.'); return null; }); }), []);

  const value = useMemo<SessionState>(() => ({
    me, loading, notice, refresh, logout, staff, staffError, reloadStaff: loadStaff,
    staffName: (id?: string) => !id ? '—' : staff.find(s => s.id === id)?.name ?? (me?.user.id === id ? me.user.name : 'Cuenta sin acceso al directorio'),
  }), [me, loading, notice, refresh, logout, staff, staffError, loadStaff]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession fuera de SessionProvider');
  return v;
}
