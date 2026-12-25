import { useMutation, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { ArrowRight, ChevronRight, ListChecks, Plus, TriangleAlert } from 'lucide-react';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import {
  listObligationEvidence, updateProjectObligation,
  type ProjectObligation,
} from '../api';
import { ComplianceList } from '../components/ComplianceList';
import { Discussion } from '../components/Discussion';
import { RequirementTraceability } from '../components/RequirementTraceability';
import { RequirementMetadata } from '../components/RequirementMetadata';
import { RequirementEvidence } from '../components/RequirementEvidence';
import { useProjectAssignees } from '../hooks/useProjectAssignees';
import { closedFinding, type ComplianceData, type projectEvidence, type WorkRow } from '../lib/compliance';
import { supportingEvidence } from '../lib/requirement-workflow';

const requirementStatusLabel = (status: string) =>
  ({
    NOT_STARTED: 'Not started',
    IN_PROGRESS: 'In progress',
    UNDER_REVIEW: 'Under review',
    READY_FOR_REVIEW: 'Ready for review',
    SATISFIED: 'Complete',
    COMPLETE: 'Complete',
    NOT_APPLICABLE: 'Not applicable',
  })[status] ?? status.replaceAll('_', ' ').toLowerCase();

const reviewStageLabel = (status: string) =>
  ({
    DRAFT: 'Not sent for review',
    READY_FOR_REVIEW: 'Ready for review',
    APPROVED: 'Approved',
    CHANGES_REQUESTED: 'Changes requested',
  })[status] ?? status.replaceAll('_', ' ').toLowerCase();


function requirementStatus(item: ProjectObligation, support?: ReturnType<typeof supportingEvidence>): Pick<WorkRow, 'status' | 'tone'> {
  if (item.status === 'NOT_APPLICABLE') return { status: 'Not applicable', tone: 'neutral' };
  if (item.approvalState === 'CHANGES_REQUESTED') return { status: 'Changes requested', tone: 'warning' };
  if (!support?.ready) return { status: support?.links.length ? 'Replace evidence' : 'Needs evidence', tone: 'warning' };
  if (!support.approvedCount) return { status: 'Evidence review', tone: 'pending' };
  if (item.approvalState === 'APPROVED') return { status: 'Approved', tone: 'success' };
  if (item.approvalState === 'READY_FOR_REVIEW') return { status: 'In review', tone: 'pending' };
  return { status: 'Ready for review', tone: 'neutral' };
}

export function ProjectRequirementsPage({ evidence, addFinding, ...data }: ComplianceData & {
  evidence: ReturnType<typeof projectEvidence>;
  addFinding: (id: string) => void;
}) {
  const { project, requirements, findings } = data;
  const rows = requirements.map(item => ({
    id: item.id, title: item.obligation.title,
    article: item.obligation.aiActArticle ?? item.obligation.legalReference,
    category: item.obligation.key?.split('-')[0], owner: item.owner, priority: item.priority,
    review: item.approvalState, count: item.evidence?.length ?? 0,
    ...requirementStatus(item, evidence.get(item.id)),
  }));
  return <ComplianceList projectId={project.id} view="requirements" items={rows}
    empty={<EmptyState icon={ListChecks} title="No requirements yet">
      <p>Complete the applicability check to identify requirements for this system.</p>
      <WorkspaceLink className="ndx-row-action" to={`/projects/${project.id}/classification`}>Open assessment <ArrowRight size={15}/></WorkspaceLink>
    </EmptyState>}
    row={id => {
      const count = findings.filter(f => f.obligationId === id && !closedFinding(f)).length;
      return count ? <span className="ndx-open-count"><TriangleAlert size={14}/>{count} {count === 1 ? 'finding' : 'findings'}</span> : null;
    }}
    detail={id => <RequirementDetail key={id} {...data} item={requirements.find(item => item.id === id)!}
      findings={findings.filter(f => f.obligationId === id)} addFinding={addFinding} />}
  />;
}

function RequirementDetail({
  project, item, canReview, refresh, findings, canEdit, addFinding,
}: ComplianceData & { item: ProjectObligation; addFinding: (id: string) => void; }) {
  const { activeCompanyId } = useAuth();

  const projectId = project.id;
  const isOwner = project.viewerRole === 'OWNER';
  const canPlan = isOwner || canReview;
  const applicable = item.status !== 'NOT_APPLICABLE';
  const evidenceQuery = useQuery({
    queryKey: ['obligationEvidence', projectId, item.id, activeCompanyId],
    queryFn: () => listObligationEvidence(projectId, item.id),
  });
  const evidence = evidenceQuery.data ?? [];
  const support = supportingEvidence(evidence);
  const reviewRequested = item.approvalState === 'READY_FOR_REVIEW';
  const canRequest =
    isOwner && ['DRAFT', 'CHANGES_REQUESTED'].includes(item.approvalState);
  const canDecide = canReview && reviewRequested;
  const update = useMutation({
    mutationFn: (input: {
      id: string;
      priority?: string;
      ownerId?: string;
      dueAt?: string;
      approvalState?: 'READY_FOR_REVIEW' | 'CHANGES_REQUESTED' | 'APPROVED';
      status?: 'UNDER_REVIEW' | 'IN_PROGRESS' | 'COMPLETE';
    }) =>
      updateProjectObligation(projectId, input.id, {
        expectedClassificationId: item.classificationResultId ?? undefined,
        priority: input.priority,
        ownerId: input.ownerId,
        dueAt: input.dueAt,
        approvalState: input.approvalState,
        status: input.status,
      }),
    onSuccess: refresh,
    onError: (error) => {
      if (isAxiosError(error) && error.response?.status === 409) void refresh();
    },
  });
  const members = useProjectAssignees(project);

  return (
    <div id={`requirement-${item.id}`} className="ndx-detail-body">
        <p className="ndx-muted">
          {requirementStatusLabel(item.status)} ·{' '}
          {reviewStageLabel(item.approvalState)}
        </p>

      {applicable && evidenceQuery.data && (
        <div className="ndx-notice ndx-next-task">
          <strong>Start here</strong>
          <p>{nextTask(item, support, canReview)}</p>
        </div>
      )}
      <RequirementTraceability
        projectId={projectId}
        requirement={item}
        evidence={evidence}
      />
      <RequirementMetadata requirement={item.obligation} />
      {applicable && (
        <section className="ndx-detail-section">
          <h3 className="text-sm font-semibold text-slate-700">Planning</h3>
          <div className="ndx-plan">
            <label className="ndx-field">
              Priority
              <select
                disabled={!canPlan || update.isPending}
                aria-label={`Priority for ${item.obligation.title}`}
                value={item.priority}
                onChange={(event) =>
                  update.mutate({
                    id: item.id,
                    priority: event.target.value,
                  })
                }
                className="ndx-control"
              >
                <option value="LOW">Low priority</option>
                <option value="MEDIUM">Medium priority</option>
                <option value="HIGH">High priority</option>
                <option value="CRITICAL">Critical priority</option>
              </select>
            </label>
            <label className="ndx-field">
              Due date
              <input
                type="date"
                disabled={!canPlan || update.isPending}
                aria-label={`Due date for ${item.obligation.title}`}
                value={item.dueAt ? item.dueAt.slice(0, 10) : ''}
                onChange={(event) =>
                  update.mutate({
                    id: item.id,
                    dueAt: event.target.value,
                  })
                }
                className="ndx-control"
              />
            </label>
            <label className="ndx-field">
              Owner
              <select
                aria-label={`Owner for ${item.obligation.title}`}
                value={item.owner?.id ?? ''}
                onChange={(event) =>
                  event.target.value &&
                  update.mutate({
                    id: item.id,
                    ownerId: event.target.value,
                  })
                }
                disabled={
                  !canPlan || update.isPending || !members.length
                }
                className="ndx-control"
              >
                <option value="">Unassigned</option>
                {item.owner && !members.some(member => member.id === item.owner?.id) &&
                  <option value={item.owner.id}>{item.owner.email}</option>}
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.email}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>
      )}
      {evidenceQuery.isError ? (
        <p role="alert" className="text-sm text-rose-700">
          Could not load linked evidence.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => void evidenceQuery.refetch()}
          >
            Retry
          </button>
        </p>
      ) : !evidenceQuery.data ? (
        <p role="status" className="text-sm text-slate-600">
          Loading linked evidence…
        </p>
      ) : (
        applicable && (
          <>
            <RequirementEvidence
              project={project}
              requirement={item}
              links={evidence}
              canReview={canReview}
              refresh={refresh}
            />
            {(canRequest || canDecide) && (
              <section className="ndx-detail-section">
                <h3 className="font-semibold text-slate-900">
                  Requirement review
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  {canRequest && (
                    <Button
                      disabled={update.isPending || !support.ready}
                      onClick={() =>
                        update.mutate({
                          id: item.id,
                          status: 'UNDER_REVIEW',
                          approvalState: 'READY_FOR_REVIEW',
                        })
                      }
                    >
                      Request requirement review
                    </Button>
                  )}
                  {canDecide && (
                    <>
                      <Button
                        disabled={update.isPending || !support.approvedCount}
                        onClick={() =>
                          update.mutate({
                            id: item.id,
                            status: 'COMPLETE',
                            approvalState: 'APPROVED',
                          })
                        }
                      >
                        Approve requirement
                      </Button>
                      <Button
                        variant="outline"
                        disabled={update.isPending}
                        onClick={() =>
                          update.mutate({
                            id: item.id,
                            status: 'IN_PROGRESS',
                            approvalState: 'CHANGES_REQUESTED',
                          })
                        }
                      >
                        Request changes
                      </Button>
                    </>
                  )}
                </div>
                {canRequest && !support.ready && (
                  <p className="text-sm text-slate-600">
                    Attach current supporting evidence to request review.
                  </p>
                )}
                {canDecide && !support.approvedCount && (
                  <p className="text-sm text-slate-600">
                    Approve current supporting evidence before approving the
                    requirement.
                  </p>
                )}
              </section>
            )}
          </>
        )
      )}
      {update.isError && (
        <p role="alert" className="text-sm text-rose-700">
          {isAxiosError<{ message?: string }>(update.error) &&
          typeof update.error.response?.data?.message === 'string'
            ? update.error.response.data.message
            : 'Could not save this requirement. Try again.'}
        </p>
      )}
      <section className="ndx-detail-section">
        <div className="ndx-between">
          <h3>Findings {findings.length > 0 && <span className="ndx-count">{findings.length}</span>}</h3>
          {canEdit && applicable && <button className="ndx-row-action" type="button" onClick={() => addFinding(item.id)}>
            <Plus size={15}/>Add finding
          </button>}
        </div>
        {findings.map(finding => <WorkspaceLink key={finding.id} to={`/projects/${projectId}/findings?item=${finding.id}`} className="ndx-related">
          <span>{finding.description}<small>{displayLabel(finding.severity)} · {displayLabel(finding.status)}</small></span>
          <ChevronRight size={16}/>
        </WorkspaceLink>)}
        {!findings.length && <small>No findings linked.</small>}
      </section>
      <Discussion project={project} target={{ linkedEntityType: 'REQUIREMENT', linkedEntityId: item.id }}/>
    </div>
  );
}

function nextTask(
  item: ProjectObligation,
  support: ReturnType<typeof supportingEvidence>,
  canReview: boolean,
) {
  if (!item.owner && !support.ready) return 'Assign an owner below, then add supporting proof.';
  if (item.approvalState === 'CHANGES_REQUESTED') return 'Review the feedback and update your evidence before resubmitting.';
  if (!support.ready)
    return 'Attach current evidence that shows how this requirement is met.';
  if (item.approvalState === 'APPROVED' && !support.approvedCount) return 'Replace or review the evidence to restore coverage.';
  if (item.approvalState === 'APPROVED')
    return 'The requirement is approved. Check its inclusion in the package.';
  if (item.approvalState === 'READY_FOR_REVIEW') {
    if (!canReview)
      return 'A reviewer can now check the evidence and record a decision.';
    return support.approvedCount
      ? 'Verify the requirement and record your decision.'
      : 'Review the supporting evidence below.';
  }
  return 'Check the supporting evidence, then request requirement review.';
}
