import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BriefcaseBusiness,
  Ellipsis,
  Plus,
  Search,
} from 'lucide-react';
import toast from 'react-hot-toast';
import type { ProjectListItem } from '@complianx/contracts/ai-systems';
import { AppShell } from '@/app/layout/AppShell';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useListFilters, useListScroll } from '@/app/layout/useWorkspaceOrigin';
import { useAuth } from '@/app/providers/AuthContext';
import { trackMarketingEvent } from '@/platform/analytics/marketing';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Menu } from '@/shared/components/ui/menu';
import { Select } from '@/shared/components/ui/select';
import {
  EmptyState,
  Person,
  SearchBox,
} from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { classificationLabel } from '../lib/onboarding-summary';
import {
  NewProjectModal,
  type NewProjectFormValues,
} from '../components/NewProjectModal';
import { CloneProjectModal } from '../components/CloneProjectModal';
import {
  cloneProject,
  createProject,
  getOrganizationProfile,
  listProjects,
  runProjectWorkflowAction,
} from '../api';
import { TRACKABLE_STEP_IDS } from '../constants/steps';
import { PROJECT_WORKFLOW_STAGES } from '../lib/workflow-stages';

function stageOf(project: ProjectListItem) {
  if (project.workflowStatus === 'ARCHIVED') return 'archived';
  if (project.workflowSummary?.nextAction)
    return project.workflowSummary.nextAction.stage;
  if (project.workflowSummary?.packageStatus === 'CURRENT') return 'report';
  return project.workflowSummary?.completedStages?.at(-1) ?? 'register';
}

function SystemRow({
  project,
  onClone,
  onArchive,
}: {
  project: ProjectListItem;
  onClone: () => void;
  onArchive: () => void;
}) {
  const { activeCompanyId, user } = useAuth();
  const id = project.id;
  const path = '/projects/' + id;
  const action = project.workflowSummary?.nextAction;
  const owner =
    project.owner?.email ??
    (project.viewerRole === 'OWNER' ? user?.email : undefined);
  const completed = new Set(
    (project.sections ?? []).map((section) => section.name),
  );
  const progress = Math.round(
    (TRACKABLE_STEP_IDS.filter((key) => completed.has(key)).length /
      TRACKABLE_STEP_IDS.length) *
      100,
  );
  const classification = classificationLabel(project.workflowSummary);
  const reviewed =
    project.workflowSummary?.classificationReviewed ??
    project.workflowSummary?.completedStages?.includes('assess');
  const assignedTo = action?.assignee?.email;
  const assignee =
    assignedTo && assignedTo !== owner
      ? assignedTo
      : !assignedTo && action?.permission === 'REVIEWER_OR_APPROVER'
        ? 'Reviewer unassigned'
        : undefined;
  const canArchive =
    ['APPROVED', 'MONITORING'].includes(project.workflowStatus ?? '') &&
    (project.viewerRole === 'OWNER' ||
      user?.companies?.some(
        (m) => m.companyId === activeCompanyId && m.role === 'ADMIN',
      ));
  return (
    <div role="row" className="ndx-row ndx-systems-row">
      <div role="cell" className="ndx-system-name">
        <WorkspaceLink to={path + '/overview'}>
          <strong>{project.name}</strong>
          <small>
            {displayLabel(project.lifecycleStage || 'draft')}
            {project.updatedAt &&
              ' · Updated ' + new Date(project.updatedAt).toLocaleDateString()}
          </small>
        </WorkspaceLink>
      </div>
      <div role="cell" className="ndx-system-owner" title={owner}>
        <Person name={owner === user?.email ? 'You' : owner} />
      </div>
      <div role="cell" className="ndx-system-classification">
        <span>{classification || 'Pending'}</span>
        {classification && (
          <small>{reviewed ? 'Reviewed' : 'Preliminary'}</small>
        )}
      </div>
      <div role="cell" className="ndx-system-stage">
        {displayLabel(stageOf(project))}
        <small>{progress}% documented</small>
      </div>
      <div role="cell" className="ndx-system-action">
        {action ? (
          <WorkspaceLink
            to={action.href}
            aria-label={project.name + ' · ' + action.actionLabel}
            className="ndx-row-action"
          >
            <span>
              {action.actionLabel}
              {assignee && <small>{assignee}</small>}
            </span>
            <ArrowRight size={16} />
          </WorkspaceLink>
        ) : (
          <WorkspaceLink to={path + '/overview'} className="ndx-row-action">
            Open overview
            <ArrowRight size={16} />
          </WorkspaceLink>
        )}
      </div>
      <div role="cell" className="ndx-system-menu">
        <Menu
          label={'Actions for ' + project.name}
          trigger={<Ellipsis size={18} />}
        >
          <WorkspaceLink to={path + '/overview'}>Overview</WorkspaceLink>
          <WorkspaceLink to={path + '/ai-system-profile'}>
            System profile
          </WorkspaceLink>
          <WorkspaceLink to={path + '/traceability'}>
            Traceability
          </WorkspaceLink>
          <WorkspaceLink to={path + '/trust'}>Trust assessment</WorkspaceLink>
          <WorkspaceLink to={path + '/compliance-package'}>
            Reports
          </WorkspaceLink>
          {project.viewerRole === 'OWNER' && (
            <button type="button" onClick={onClone}>
              Duplicate system
            </button>
          )}
          {canArchive && (
            <button type="button" onClick={onArchive}>
              Archive system
            </button>
          )}
        </Menu>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { user, token, initializing, activeCompanyId } = useAuth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { params, filter, clear } = useListFilters();
  const search = params.get('search') ?? '';
  const owner = params.get('owner') ?? '';
  const stage = params.get('stage') ?? '';
  const [creating, setCreating] = useState(false);
  const [cloneTarget, setCloneTarget] = useState<ProjectListItem>();
  const [archiveTarget, setArchiveTarget] = useState<ProjectListItem>();
  const query = useQuery({
    queryKey: ['projects', activeCompanyId],
    enabled: Boolean(token && activeCompanyId),
    queryFn: listProjects,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const organization = useQuery({
    queryKey: ['organizationProfile', activeCompanyId],
    enabled: Boolean(token && activeCompanyId),
    queryFn: getOrganizationProfile,
    staleTime: 60_000,
  });
  useListScroll(query.isSuccess);
  const refresh = () =>
    client.invalidateQueries({ queryKey: ['projects', activeCompanyId] });
  const create = useMutation({
    mutationFn: ({
      values,
    }: {
      values: NewProjectFormValues;
      continueToAssessment: boolean;
    }) => createProject(values),
    onSuccess: (project, { continueToAssessment }) => {
      void refresh();
      setCreating(false);
      toast.success(
        continueToAssessment ? 'AI system registered' : 'Draft saved',
      );
      trackMarketingEvent('ai_system_registered');
      const path = continueToAssessment
        ? 'classification'
        : 'ai-system-profile';
      navigate(`/projects/${project.id}/${path}`, {
        state: {
          origin: {
            href: '/dashboard' + (params.size ? '?' + params.toString() : ''),
            label: 'AI systems',
            y: window.scrollY,
            companyId: activeCompanyId,
          },
        },
      });
    },
  });
  const clone = useMutation({
    mutationFn: (payload: { projectId: string; name: string }) =>
      cloneProject(payload.projectId, payload.name),
    onSuccess: () => {
      void refresh();
      setCloneTarget(undefined);
      toast.success('System duplicated');
    },
    onError: () => toast.error('Unable to duplicate the system. Try again.'),
  });
  const archive = useMutation({
    mutationFn: (project: ProjectListItem) =>
      runProjectWorkflowAction({
        endpoint: `/projects/${project.id}/workflow/archive`,
        body: { expectedVersion: project.workflowVersion },
      }),
    onSuccess: (_, project) => {
      void refresh();
      void client.invalidateQueries({
        queryKey: ['project', project.id, activeCompanyId],
      });
      void client.invalidateQueries({
        queryKey: ['project-workflow-summary', project.id, activeCompanyId],
      });
      setArchiveTarget(undefined);
      toast.success('System archived');
    },
  });

  if (!initializing && !token) return <Navigate to="/login" replace />;
  if (!activeCompanyId) return <Navigate to="/company" replace />;
  const systems = query.data ?? [];
  const owners = new Map(
    systems.flatMap((p) =>
      p.owner ? [[p.owner.id, p.owner.email] as const] : [],
    ),
  );
  const current = systems.filter((p) => p.workflowStatus !== 'ARCHIVED');
  const results = systems.filter(
    (p) =>
      p.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) &&
      (!owner || p.owner?.id === owner) &&
      (stage ? stageOf(p) === stage : p.workflowStatus !== 'ARCHIVED'),
  );
  return (
    <AppShell>
      <div className="ndx-page-heading">
        <div>
          <h1>AI systems</h1>
          {query.isSuccess && (
            <p>
              {current.length} active{' '}
              {current.length === 1 ? 'system' : 'systems'}
            </p>
          )}
        </div>
        <Button
          type="button"
          onClick={() => {
            create.reset();
            setCreating(true);
          }}
        >
          <Plus size={18} />
          Add an AI system
        </Button>
      </div>
      <section className="ndx-surface" aria-label="AI systems">
        <div className="ndx-toolbar">
          <SearchBox
            label="Search systems"
            value={search}
            onChange={(value) => filter('search', value)}
          />
          <Select
            aria-label="Filter by owner"
            value={owner}
            onChange={(event) => filter('owner', event.target.value)}
          >
            <option value="">All owners</option>
            {Array.from(owners, ([id, email]) => (
              <option key={id} value={id}>
                {email}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by stage"
            value={stage}
            onChange={(event) => filter('stage', event.target.value)}
          >
            <option value="">All stages</option>
            {PROJECT_WORKFLOW_STAGES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
            <option value="archived">Archived</option>
          </Select>
        </div>
        {query.isPending ? (
          <p role="status" className="ndx-pad">
            Loading AI systems…
          </p>
        ) : query.isError ? (
          <p role="alert" className="ndx-pad">
            Could not load AI systems.{' '}
            <button className="ndx-link" onClick={() => void query.refetch()}>
              Retry
            </button>
          </p>
        ) : results.length ? (
          <div role="table" aria-label="System list">
            <div className="ndx-column-head ndx-systems-row" role="row">
              {[
                'AI system',
                'Owner',
                'Classification',
                'Stage',
                'Next action',
                '',
              ].map((label) => (
                <span key={label} role="columnheader">
                  {label || <span className="sr-only">Actions</span>}
                </span>
              ))}
            </div>
            {results.map((project) => (
              <SystemRow
                key={project.id}
                project={project}
                onClone={() => setCloneTarget(project)}
                onArchive={() => {
                  archive.reset();
                  setArchiveTarget(project);
                }}
              />
            ))}
          </div>
        ) : systems.length ? (
          <EmptyState title="No systems match your filters" icon={Search}>
            <Button type="button" variant="outline" onClick={clear}>
              Clear filters
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            title="Register your first AI system"
            icon={BriefcaseBusiness}
          >
            <p>Start with the intended use and the people affected.</p>
            <Link to="/demo/loan-approval-ai" className="ndx-link">
              Try a safe fictional example
            </Link>
          </EmptyState>
        )}
      </section>
      <NewProjectModal
        isOpen={creating}
        onClose={() => setCreating(false)}
        organizationProfile={organization.data}
        owner={user?.email}
        isSubmitting={create.isPending}
        error={
          create.isError
            ? 'Unable to register this system. Check the details and try again.'
            : undefined
        }
        onSubmit={(values, continueToAssessment) =>
          create.mutate({ values, continueToAssessment })
        }
      />
      <CloneProjectModal
        isOpen={Boolean(cloneTarget)}
        projectName={cloneTarget?.name ?? ''}
        defaultName={cloneTarget ? cloneTarget.name + ' copy' : ''}
        isSubmitting={clone.isPending}
        onClose={() => setCloneTarget(undefined)}
        onSubmit={(name) => {
          if (cloneTarget) clone.mutate({ projectId: cloneTarget.id, name });
        }}
      />
      {archiveTarget && (
        <Dialog
          title="Archive this AI system?"
          onClose={() => setArchiveTarget(undefined)}
          busy={archive.isPending}
        >
          <p>
            {archiveTarget.name} will move to Archived. This action is
            permanent.
          </p>
          {archive.isError && (
            <p role="alert" className="ndx-notice">
              Unable to archive the system. Reload its current status and try
              again.
            </p>
          )}
          <div className="ndx-actions">
            <Button
              type="button"
              variant="outline"
              disabled={archive.isPending}
              onClick={() => setArchiveTarget(undefined)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={archive.isPending}
              onClick={() => archive.mutate(archiveTarget)}
            >
              {archive.isPending ? 'Archiving…' : 'Confirm archive'}
            </Button>
          </div>
        </Dialog>
      )}
    </AppShell>
  );
}
