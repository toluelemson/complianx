import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { ArrowRight, ClipboardCheck } from 'lucide-react';
import type { ProjectListItem } from '@complianx/contracts/ai-systems';
import { AppShell } from '@/app/layout/AppShell';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useListFilters, useListScroll } from '@/app/layout/useWorkspaceOrigin';
import { useAuth } from '@/app/providers/AuthContext';
import { Select } from '@/shared/components/ui/select';
import {
  EmptyState,
  Person,
  SearchBox,
  Status,
} from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { listProjects } from '../api';

const statuses = [
  'READY_FOR_REVIEW',
  'IN_REVIEW',
  'RESUBMITTED',
  'CHANGES_REQUESTED',
  'APPROVED',
];

function reviewTask(project: ProjectListItem) {
  if (project.workflowSummary?.nextReviewAction)
    return project.workflowSummary.nextReviewAction;
  const next = project.workflowSummary?.nextAction;
  if (next?.permission === 'REVIEWER_OR_APPROVER') return next;
  return undefined;
}

export default function ReviewsPage() {
  const { token, initializing, activeCompanyId, user } = useAuth();
  const { params, filter } = useListFilters();
  const search = params.get('search') ?? '';
  const mine = params.get('view') !== 'all';
  const query = useQuery({
    queryKey: ['projects', activeCompanyId],
    enabled: Boolean(token && activeCompanyId),
    queryFn: listProjects,
  });
  useListScroll(query.isSuccess);
  const projects = (query.data ?? []).filter((project) => {
    const task = reviewTask(project);
    if (!task && !statuses.includes(project.workflowStatus ?? '')) return false;
    if (
      mine &&
      !['REVIEWER', 'APPROVER'].includes(project.viewerRole) &&
      task?.assignee?.id !== user?.id &&
      !(
        project.viewerRole === 'OWNER' &&
        project.workflowStatus === 'CHANGES_REQUESTED'
      )
    )
      return false;
    return project.name.toLowerCase().includes(search.trim().toLowerCase());
  });
  if (!initializing && !token) return <Navigate to="/login" replace />;

  return (
    <AppShell title="Reviews">
      <section className="ndx-surface" aria-label="Review queue">
        <div className="ndx-toolbar">
          <SearchBox
            label="Search reviews"
            value={search}
            onChange={(value) => filter('search', value)}
          />
          <Select
            aria-label="Review assignment"
            value={mine ? 'mine' : 'all'}
            onChange={(event) => filter('view', event.target.value)}
          >
            <option value="mine">My reviews</option>
            <option value="all">All reviews</option>
          </Select>
        </div>
        {query.isPending ? (
          <p className="ndx-pad" role="status">
            Loading reviews…
          </p>
        ) : query.isError ? (
          <p className="ndx-pad" role="alert">
            Could not load reviews.{' '}
            <button className="ndx-link" onClick={() => void query.refetch()}>
              Retry
            </button>
          </p>
        ) : !projects.length ? (
          <EmptyState title="No matching reviews" icon={ClipboardCheck}>
            <p>Submissions and assigned decisions appear here.</p>
          </EmptyState>
        ) : (
          <>
            <div className="ndx-column-head ndx-queue-row">
              <span>AI system</span>
              <span>Assigned reviewer</span>
              <span>Status</span>
              <span>Next action</span>
            </div>
            {projects.map((project) => {
              const task = reviewTask(project);
              const status = project.workflowStatus;
              const href = `/projects/${project.id}/review-approval`;
              return (
                <div key={project.id} className="ndx-row ndx-queue-row">
                  <WorkspaceLink to={href}>
                    <strong>{project.name}</strong>
                    <small>
                      {project.workflowVersion
                        ? 'Version ' + project.workflowVersion + ' · '
                        : ''}
                      Updated {new Date(project.updatedAt).toLocaleDateString()}
                    </small>
                  </WorkspaceLink>
                  <Person
                    name={
                      task?.assignee?.email ??
                      project.reviewer?.email ??
                      project.approver?.email
                    }
                  />
                  <Status
                    tone={
                      status === 'CHANGES_REQUESTED'
                        ? 'warning'
                        : status === 'APPROVED' && !task
                          ? 'success'
                          : 'pending'
                    }
                  >
                    {task && task.entityType !== 'project'
                      ? 'Needs review'
                      : displayLabel(status)}
                  </Status>
                  <WorkspaceLink
                    className="ndx-row-action"
                    to={task?.href ?? href}
                  >
                    {task?.actionLabel ??
                      (status === 'CHANGES_REQUESTED'
                        ? 'View feedback'
                        : 'Open review')}
                    <ArrowRight size={16} />
                  </WorkspaceLink>
                </div>
              );
            })}
          </>
        )}
      </section>
    </AppShell>
  );
}
