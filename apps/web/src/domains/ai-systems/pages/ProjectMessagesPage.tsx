import { Navigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/app/layout/AppShell';
import { useAuth } from '@/app/providers/AuthContext';
import { getProject } from '../api';
import { Discussion } from '../components/Discussion';
import '@/styles/compliance.css';

export default function ProjectMessagesPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { token, initializing, activeCompanyId } = useAuth();
  const project = useQuery({
    queryKey: ['project', projectId, activeCompanyId],
    enabled: Boolean(token && activeCompanyId && projectId),
    queryFn: () => getProject(projectId),
  });
  if (!initializing && !token) return <Navigate to="/login" replace />;
  return <AppShell projectId={projectId}>
    <div className="ndx-narrow">
      <div className="ndx-page-heading"><h2>Messages</h2></div>
      <div className="ndx-surface ndx-pad">
        {project.isError ? <p className="ndx-notice" role="alert">Could not load messages.
          <button className="ndx-link" onClick={() => void project.refetch()}>Retry</button>
        </p> : project.data ? <Discussion project={project.data} key={projectId}/> : <p role="status">Loading messages…</p>}
      </div>
    </div>
  </AppShell>;
}
