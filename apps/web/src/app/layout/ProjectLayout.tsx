import { Outlet, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthContext';
import { RouteBoundary } from '@/app/routing/RouteBoundary';
import { AppShell } from './AppShell';

export default function ProjectLayout() {
  const { projectId } = useParams();
  const { activeCompanyId } = useAuth();

  return (
    <AppShell key={activeCompanyId} projectId={projectId}>
      <RouteBoundary inline>
        <Outlet />
      </RouteBoundary>
    </AppShell>
  );
}
