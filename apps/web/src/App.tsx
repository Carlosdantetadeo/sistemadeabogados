import {Navigate, Route, Routes} from 'react-router-dom';
import {useSession} from './auth/session';
import {Layout} from './Layout';
import {CaseDetailPage, CasesPage} from './pages/Cases';
import {PortalCasePage, PortalPage} from './pages/Portal';
import {StaffAdminPage} from './pages/Admin';
import {ClientDetailPage, ClientsPage} from './pages/Clients';
import {AgendaPage, MailboxesPage} from './pages/Agenda';
import {CollectionsPage, FinanceSummaryPage} from './pages/Finance';
import {Login} from './pages/Login';
import {ClaudePage} from './pages/Claude';
import {AgentPage, AgentUsagePage} from './pages/Agent';
import {ProjectDetailPage, ProjectsPage} from './pages/Projects';
import {Loading, Page} from './ui';

export function App() {
  const {me, loading} = useSession();
  if (loading) return <div className="boot"><Loading text="Comprobando la sesión…" /></div>;
  if (!me) return <Login />;
  const client = me.user.role === 'client';
  const owner = me.user.role === 'manager' || me.user.role === 'superadmin';
  return <Routes>
    <Route element={<Layout />}>
      <Route index element={<Navigate to={client ? '/portal' : '/agenda'} replace />} />
      {client ? <><Route path="portal" element={<PortalPage />} /><Route path="portal/:id" element={<PortalCasePage />} /></> : <>
        <Route path="clientes" element={<ClientsPage />} />
        <Route path="clientes/:id" element={<ClientDetailPage />} />
        <Route path="casos" element={<ProjectsPage />} />
        <Route path="casos/:id" element={<ProjectDetailPage />} />
        <Route path="expedientes" element={<CasesPage />} />
        <Route path="expedientes/:id" element={<CaseDetailPage />} />
        <Route path="agenda" element={<AgendaPage />} />
        <Route path="casillas" element={<MailboxesPage />} />
        <Route path="finanzas" element={<FinanceSummaryPage />} />
        <Route path="cobranza" element={<CollectionsPage />} />
        <Route path="personal" element={<StaffAdminPage />} />
        <Route path="conectar-claude" element={<ClaudePage />} />
        {owner && <><Route path="agente" element={<AgentPage />} /><Route path="agente/uso" element={<AgentUsagePage />} /></>}
      </>}
      <Route path="*" element={<Page title="Página no encontrada" description="La dirección no existe o no está disponible para tu perfil."><></></Page>} />
    </Route>
  </Routes>;
}
