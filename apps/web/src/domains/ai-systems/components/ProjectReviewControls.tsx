import { useState } from 'react';
import { Dialog } from '@/shared/components/ui/dialog';
import { Input } from '@/shared/components/ui/input';
import { Textarea } from '@/shared/components/ui/textarea';
import { Button } from '@/shared/components/ui/button';
import { displayLabel } from '@/shared/utilities/display';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import type {
  ProjectDetail,
  SectionWithMeta,
} from '@complianx/contracts/ai-systems';
import { useAuth } from '@/app/providers/AuthContext';
import { ReviewApprovalPanel } from '@/domains/workflows/components/ReviewApprovalPanel';
import {
  getBillingPlan,
  listProjectReviewers,
  runProjectWorkflowAction,
} from '../api';
import { STEP_CONFIG, sectionTitle } from '../constants/steps';
import { useProjectWorkflow } from '../hooks/useProjectWorkflow';
import {
  canApproveProject,
  canRequestProjectChanges,
  canStartProjectReview,
  hasFieldValue,
  isValidApprovalSignature,
} from '../lib/project-page-logic';

export function ProjectReviewControls({
  project,
  sections,
}: {
  project: ProjectDetail;
  sections: SectionWithMeta[];
}) {
  const { user, activeCompanyId } = useAuth();
  const client = useQueryClient();
  const [reviewerChoice, setReviewerChoice] = useState<string>();
  const [approverChoice, setApproverChoice] = useState<string>();
  const [reviewMessage, setReviewMessage] = useState('');
  const [changes, setChanges] = useState(false);
  const [signature, setSignature] = useState('');
  const [showSignature, setShowSignature] = useState(false);
  const role = project.viewerRole ?? 'MEMBER';
  const status = project.workflowStatus ?? 'DRAFT';
  const owner = role === 'OWNER';
  const membershipRole = user?.companies?.find(m => m.companyId === activeCompanyId)?.role;
  const userRole =
    membershipRole ?? (!user?.companies?.length ? user?.role : undefined);
  const admin = userRole === 'ADMIN';
  const canStartReview = canStartProjectReview(role, userRole);
  const canApprove = canApproveProject(role, userRole);
  const canRequestChanges = canRequestProjectChanges(role, userRole);
  const monetizationEnabled =
    import.meta.env.VITE_MONETIZATION_ENABLED !== 'false';
  const plan = useQuery({
    queryKey: ['billing', 'plan', activeCompanyId],
    enabled: monetizationEnabled && Boolean(activeCompanyId),
    queryFn: getBillingPlan,
  });
  const isPaidPlan =
    !monetizationEnabled || (plan.data?.limits.reviewApproval ?? (plan.data?.plan ?? 'FREE') !== 'FREE');
  const reviewers = useQuery({
    queryKey: ['projectReviewers', project.id, activeCompanyId],
    enabled: Boolean(owner && project.companyId && activeCompanyId),
    queryFn: () => listProjectReviewers(project.id),
  });
  const assigned = [project.reviewer, project.approver].filter(person => person != null);
  const candidates = [...new Map([...assigned, ...(reviewers.data ?? [])].map(person => [person.id, person])).values()];
  const availableReviewers = candidates.filter(person => person.id === project.reviewerId || ['REVIEWER', 'ADMIN'].includes(person.role));
  const reviewerId = (reviewerChoice ?? project.reviewerId) || null;
  const approverId = (approverChoice ?? project.approverId) || null;
  const sectionByName = new Map(
    sections.map((section) => [section.name, section]),
  );
  const documentationSteps = STEP_CONFIG.filter(
    (step) => step.fields.length,
  ).map((step) => {
    const section = sectionByName.get(step.id);
    return {
      stepId: section?.id ?? step.id,
      title: step.title,
      missing: step.fields.filter(
        (field) => !hasFieldValue(section?.content?.[field.name]),
      ).length,
      status: section?.workflowStatus ?? 'DRAFT',
    };
  });
  const documentationIds = new Set(
    documentationSteps.map((step) => step.stepId),
  );
  const trackableSteps = [
    ...documentationSteps,
    ...sections
      .filter((section) => !documentationIds.has(section.id))
      .map((section) => ({
        stepId: section.id,
        title: sectionTitle(section.name),
        missing: 0,
        status: section.workflowStatus,
      })),
  ];
  const allFieldsComplete = documentationSteps.every(
    (step) => step.missing === 0,
  );
  const invalidate = async () => {
    await Promise.all([
      client.invalidateQueries({
        queryKey: ['project', project.id, activeCompanyId],
      }),
      client.invalidateQueries({
        queryKey: ['sections', project.id, activeCompanyId],
      }),
      client.invalidateQueries({
        queryKey: ['project-workflow-summary', project.id, activeCompanyId],
      }),
      client.invalidateQueries({ queryKey: ['projects', activeCompanyId] }),
    ]);
  };
  const workflow = useProjectWorkflow({
    projectId: project.id,
    status,
    version: project.workflowVersion,
    isPaidPlan,
    isOwner: owner,
    canStartReview,
    canApprove,
    canRequestChanges,
    allFieldsComplete,
    reviewerId,
    approverId,
    reviewMessage,
    onPaywall: () => window.dispatchEvent(new Event('paywall')),
    onSuccess: () => {
      void invalidate();
      setChanges(false);
      setShowSignature(false);
      setSignature('');
      setReviewMessage('');
    },
  });
  const sectionAction = useMutation({
    mutationFn: ({
      id,
      action,
      signature,
    }: {
      id: string;
      action: string;
      signature?: string;
    }) =>
      runProjectWorkflowAction({
        endpoint: `/sections/${id}/workflow/${action}`,
        body: signature ? { signature } : {},
      }),
    onSuccess: async () => {
      await invalidate();
      toast.success('Section review updated');
    },
    onError: () => toast.error('Unable to update section review'),
  });
  const starting = ['READY_FOR_REVIEW', 'RESUBMITTED'].includes(status);
  const assignmentsLocked =
    starting ||
    [
      'IN_REVIEW',
      'APPROVED',
      'MONITORING',
      'ARCHIVED',
      'REJECTED',
      'CANCELLED',
    ].includes(status);
  const canSubmit = starting
    ? canStartReview
    : owner && !assignmentsLocked && Boolean(reviewerId) && allFieldsComplete;

  return (
    <>
      <ReviewApprovalPanel
        trackableSteps={trackableSteps}
        projectStatusLabel={status}
        projectStatusDisplay={displayLabel(status)}
        sections={sections}
        isPaidPlan={isPaidPlan}
        pending={workflow.isPending}
        onSendForReview={workflow.sendForReview}
        sendForReviewLabel={
          starting
            ? 'Start review'
            : status === 'CHANGES_REQUESTED'
              ? 'Resubmit project'
              : 'Send for review'
        }
        onApprove={() => setShowSignature(true)}
        onRequestChanges={() => setChanges(true)}
        reviewerId={reviewerId}
        approverId={approverId}
        onReviewerChange={setReviewerChoice}
        onApproverChange={setApproverChoice}
        reviewMessage={reviewMessage}
        setReviewMessage={setReviewMessage}
        reviewers={candidates}
        availableReviewers={availableReviewers}
        canAssignSelf={owner && (membershipRole === 'REVIEWER' || admin) && availableReviewers.some(member => member.id === user?.id)}
        canSendForReview={owner || canStartReview}
        canStartReview={canStartReview}
        sendForReviewDisabled={!isPaidPlan || workflow.isPending || !canSubmit}
        canApprove={canApprove}
        canRequestChanges={canRequestChanges}
        disableAssignmentFields={assignmentsLocked || !owner}
        userId={user?.id}
        projectId={project.id}
        canCompleteSections={owner || admin}
        canReviewSections={role === 'REVIEWER' || admin}
        sectionActionPending={sectionAction.isPending}
        onSectionWorkflowAction={(sectionId, action, signature) =>
          sectionAction.mutate({ id: sectionId, action, signature })
        }
      />
      {showSignature && <Dialog title="Approve project" onClose={() => setShowSignature(false)} busy={workflow.isPending}>
        <form className="ndx-stack" onSubmit={event => {
          event.preventDefault();
          if (!workflow.isPending && isValidApprovalSignature(signature)) workflow.approveWithSignature(signature.trim());
        }}>
          <p>Sign to approve the current project version and its reviewed sections.</p>
          <label className="ndx-field">Signature
            <Input required value={signature} disabled={workflow.isPending} onChange={event => setSignature(event.target.value)} />
          </label>
          <div className="ndx-actions">
            <Button type="button" variant="outline" disabled={workflow.isPending} onClick={() => setShowSignature(false)}>Cancel</Button>
            <Button type="submit" disabled={!signature.trim() || workflow.isPending}>Record approval</Button>
          </div>
        </form>
      </Dialog>}
      {changes && <Dialog title="Request changes" onClose={() => setChanges(false)} busy={workflow.isPending}>
        <label className="ndx-field">What needs to change?
          <Textarea value={reviewMessage} disabled={workflow.isPending} onChange={event => setReviewMessage(event.target.value)} />
        </label>
        <div className="ndx-actions">
          <Button variant="outline" disabled={workflow.isPending} onClick={() => setChanges(false)}>Cancel</Button>
          <Button disabled={!reviewMessage.trim() || workflow.isPending} onClick={workflow.requestChanges}>Send request</Button>
        </div>
      </Dialog>}
    </>
  );
}
