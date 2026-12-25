import { Navigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { AppShell } from '@/app/layout/AppShell';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useAuth } from '@/app/providers/AuthContext';
import { Person, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { getProject, getProjectWorkflowSummary } from '../api';
import { ProjectReviewControls } from '../components/ProjectReviewControls';

export default function ProjectReviewPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { token, initializing, activeCompanyId } = useAuth();
  const enabled = Boolean(token && projectId && activeCompanyId);
  const project = useQuery({
    queryKey: ['project', projectId, activeCompanyId], enabled,
    queryFn: () => getProject(projectId),
  });
  const summary = useQuery({
    queryKey: ['project-workflow-summary', projectId, activeCompanyId], enabled,
    queryFn: () => getProjectWorkflowSummary(projectId),
  });
  if (!initializing && !token) return <Navigate to="/login" replace />;
  const actions = (summary.data?.actions ?? []).filter(item =>
    item.entityType !== 'project' && item.entityType !== 'package');
  const decisions = project.data?.statusEvents ?? [];
  const feedback = project.data?.workflowStatus === 'CHANGES_REQUESTED' ? decisions.find(event => event.status === 'CHANGES_REQUESTED') : undefined;
  return <AppShell projectId={projectId}>
    {project.isError ? <p role="alert" className="ndx-notice">Could not load review details.
      <button className="ndx-link" onClick={() => void project.refetch()}>Retry</button>
    </p> : !project.data ? <p role="status">Loading review…</p> : <div className="ndx-stack">
      {feedback?.note && <section className="ndx-surface ndx-pad ndx-review-gate">
        <h3>Changes requested by {feedback.actor?.email ?? 'your reviewer'}</h3>
        <p>{feedback.note}</p>
        <WorkspaceLink to={`/projects/${projectId}/compliance-workspace`} className="ndx-link">Revise documentation</WorkspaceLink>
      </section>}
      <ProjectReviewControls key={activeCompanyId + projectId} project={project.data} sections={project.data.sections ?? []}/>
      <div className="ndx-split ndx-review-body">
        <section className="ndx-surface">
          <div className="ndx-section-heading"><h2>Before export</h2>{actions.length > 0 && <small>{actions.length} open</small>}</div>
          {summary.isError ? <p className="ndx-pad" role="alert">Could not check the remaining work. <button className="ndx-link" onClick={() => void summary.refetch()}>Retry</button></p>
            : summary.isPending ? <p className="ndx-pad" role="status">Checking remaining work…</p>
            : !actions.length ? <div className="ndx-pad">
              <WorkspaceLink className="ndx-row-action" to={`/projects/${projectId}/compliance-package`}>Check report readiness <ArrowRight size={16}/></WorkspaceLink>
            </div> : actions.map(item => <WorkspaceLink key={item.entityId + item.title} to={item.href} className="ndx-row ndx-review-task">
              <span><strong>{item.title}</strong><small>{item.detail}</small></span>
              <Status tone={item.category === 'WAITING' ? 'pending' : 'warning'}>{item.category === 'WAITING' ? 'Waiting' : 'Action needed'}</Status>
              <ArrowRight size={16}/>
            </WorkspaceLink>)}
        </section>
        <aside className="ndx-surface ndx-pad ndx-stack">
          <h2>Decision history</h2>
          {decisions.length ? <ol className="ndx-decision-history">
            {decisions.map(event => <li key={event.id}>
              <div className="ndx-between">
                <strong>{displayLabel(event.status)}</strong>
                <small>{new Date(event.createdAt).toLocaleString()}</small>
              </div>
              <Person name={event.actor?.email} label="Automated update"/>
              {event.note && <p className="whitespace-pre-wrap">{event.note}</p>}
              {event.signature && <small>Signed by {event.signature}</small>}
            </li>)}
          </ol> : <p className="ndx-muted">No decisions recorded yet.</p>}
        </aside>
      </div>
    </div>}
  </AppShell>;
}
