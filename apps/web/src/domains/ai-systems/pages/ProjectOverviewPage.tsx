import { Link, Navigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import {
  ArrowRight,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileCheck2,
  ListChecks,
} from 'lucide-react';
import type { ProjectWorkflowAction } from '@complianx/contracts/ai-systems';
import { AppShell } from '@/app/layout/AppShell';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { EmptyState, Person, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { classificationLabel } from '../lib/onboarding-summary';
import { getProjectWorkflowSummary } from '../api';

function ActionRow({ action }: { action: ProjectWorkflowAction }) {
  const Icon =
    action.category === 'WAITING'
      ? Clock3
      : action.category === 'BLOCKED'
        ? CircleAlert
        : ListChecks;
  return (
    <WorkspaceLink to={action.href} className="ndx-row ndx-task-row">
      <span className="ndx-task-icon">
        <Icon size={18} />
      </span>
      <span>
        <strong>{action.title}</strong>
        <small>{action.detail}</small>
      </span>
      <small>
        {action.assignee?.email ??
          (action.permission === 'REVIEWER_OR_APPROVER'
            ? 'Reviewer unassigned'
            : 'Project owner')}
      </small>
      <span className="ndx-row-action">
        {action.actionLabel}
        <ChevronRight size={16} />
      </span>
    </WorkspaceLink>
  );
}

export default function ProjectOverviewPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { token, initializing, activeCompanyId, user } = useAuth();
  const summaryQuery = useQuery({
    queryKey: ['project-workflow-summary', projectId, activeCompanyId],
    enabled: Boolean(token && projectId && activeCompanyId),
    queryFn: () => getProjectWorkflowSummary(projectId),
    refetchOnMount: 'always',
  });
  const summary = summaryQuery.data;
  if (!initializing && !token) return <Navigate to="/login" replace />;
  if (summaryQuery.isError || !activeCompanyId) {
    const unavailable =
      !activeCompanyId ||
      (isAxiosError(summaryQuery.error) &&
        [403, 404].includes(summaryQuery.error.response?.status ?? 0));
    return (
      <AppShell>
        <section role="alert" className="ndx-surface ndx-pad space-y-3">
          <h1>
            {unavailable
              ? 'AI system unavailable'
              : 'Could not load the workflow'}
          </h1>
          {unavailable && (
            <p>Check that you are in the correct organization.</p>
          )}
          <div className="ndx-actions">
            {!unavailable && (
              <Button
                variant="outline"
                type="button"
                onClick={() => void summaryQuery.refetch()}
              >
                Retry
              </Button>
            )}
            <Button asChild>
              <Link to="/dashboard">Return to dashboard</Link>
            </Button>
          </div>
        </section>
      </AppShell>
    );
  }
  const action = summary?.nextAction;
  const others = (summary?.actions ?? []).filter(
    (item) => item.title !== action?.title || item.href !== action?.href,
  );
  const company = user?.companies?.find((m) => m.companyId === activeCompanyId);
  const base = `/projects/${projectId}`;
  return (
    <AppShell projectId={projectId}>
      {!summary ? (
        <p role="status">Loading workflow…</p>
      ) : (
        <div className="ndx-stack">
          {action && (
            <section className="ndx-surface ndx-pad ndx-overview-next">
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <small>Next action</small>
                  <Person
                    name={action.assignee?.email}
                    label={
                      action.permission === 'REVIEWER_OR_APPROVER'
                        ? 'Reviewer unassigned'
                        : 'Project owner'
                    }
                  />
                </div>
                <h2>{action.title}</h2>
                <p>{action.detail}</p>
              </div>
              <Button asChild>
                <WorkspaceLink to={action.href}>
                  {action.actionLabel}
                  <ArrowRight size={17} />
                </WorkspaceLink>
              </Button>
            </section>
          )}
          <div className="ndx-split">
            <section className="ndx-surface">
              <div className="ndx-section-heading">
                <h2>Outstanding work</h2>
                {others.length > 0 && (
                  <span className="ndx-count">{others.length}</span>
                )}
              </div>
              {others.length ? (
                others.map((item) => (
                  <ActionRow action={item} key={item.href + item.title} />
                ))
              ) : (
                <EmptyState
                  title={action ? 'No other open items' : 'No open items'}
                  icon={FileCheck2}
                />
              )}
            </section>
            <aside className="ndx-surface ndx-pad ndx-overview-details space-y-4">
              <h2>System details</h2>
              <div>
                <div className="ndx-info-pair">
                  <small>Owner</small>
                  <Person name={summary.owner?.email} />
                </div>
                {company?.companyName && (
                  <div className="ndx-info-pair">
                    <small>Organization</small>
                    <strong>{company.companyName}</strong>
                  </div>
                )}
                <div className="ndx-info-pair">
                  <small>Classification</small>
                  <strong>
                    {classificationLabel(summary) || 'Not assessed'}
                  </strong>
                </div>
                <div className="ndx-info-pair">
                  <small>Requirements</small>
                  <strong>
                    {summary.verifiedRequirements} of{' '}
                    {summary.applicableRequirements} approved
                  </strong>
                </div>
                <div className="ndx-info-pair">
                  <small>Project review</small>
                  <Status
                    tone={
                      summary.workflowStatus === 'APPROVED'
                        ? 'success'
                        : summary.workflowStatus === 'CHANGES_REQUESTED'
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {displayLabel(summary.workflowStatus)}
                  </Status>
                </div>
              </div>
              <div className="ndx-divider pt-4">
                <small>Intended use</small>
                <p className="mt-1">
                  {summary.intendedUse || 'Add the intended use in Register.'}
                </p>
              </div>
              <WorkspaceLink
                className="inline-flex items-center gap-2 ndx-link"
                to={base + '/ai-system-profile'}
              >
                System profile
                <ArrowRight size={16} />
              </WorkspaceLink>
            </aside>
          </div>
        </div>
      )}
    </AppShell>
  );
}
