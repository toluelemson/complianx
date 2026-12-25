import { useState } from 'react';
import { ArrowRight, ChevronRight, FileText } from 'lucide-react';
import type { ReviewerItem, SectionWithMeta, TrackableStepSummary } from '@complianx/contracts/ai-systems';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { Person, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { STEP_CONFIG } from '@/domains/ai-systems/constants/steps';
import '@/styles/review-approval.css';

interface ReviewApprovalPanelProps {
  trackableSteps: TrackableStepSummary[];
  projectStatusLabel: string;
  projectStatusDisplay?: string;
  onSendForReview: () => void;
  sendForReviewLabel?: string;
  onApprove: () => void;
  onRequestChanges: () => void;
  reviewerId: string | null;
  approverId: string | null;
  onReviewerChange: (value: string) => void;
  onApproverChange: (value: string) => void;
  reviewMessage: string;
  setReviewMessage: (value: string) => void;
  reviewers: ReviewerItem[];
  availableReviewers: ReviewerItem[];
  canAssignSelf: boolean;
  canSendForReview?: boolean;
  canStartReview?: boolean;
  sendForReviewDisabled?: boolean;
  canApprove?: boolean;
  canRequestChanges?: boolean;
  disableAssignmentFields?: boolean;
  userId?: string;
  projectId?: string;
  canCompleteSections?: boolean;
  canReviewSections?: boolean;
  onSectionWorkflowAction?: (
    stepId: string,
    action: 'complete' | 'start-review' | 'approve',
    signature?: string,
  ) => void;
  sectionActionPending?: boolean;
  isPaidPlan?: boolean;
  sections?: SectionWithMeta[];
  pending?: boolean;
}

export function ReviewApprovalPanel({
  trackableSteps,
  projectStatusLabel,
  projectStatusDisplay,
  onSendForReview,
  sendForReviewLabel = 'Send for review',
  onApprove,
  onRequestChanges,
  reviewerId,
  approverId,
  onReviewerChange,
  onApproverChange,
  reviewMessage,
  setReviewMessage,
  reviewers,
  availableReviewers,
  canAssignSelf,
  canSendForReview = true,
  canStartReview = true,
  sendForReviewDisabled,
  canApprove = true,
  canRequestChanges = true,
  disableAssignmentFields = false,
  userId,
  projectId,
  canCompleteSections = false,
  canReviewSections = false,
  onSectionWorkflowAction,
  sectionActionPending = false,
  sections = [], isPaidPlan = true, pending = false,
}: ReviewApprovalPanelProps) {

  const [sectionId, setSectionId] = useState<string>();
  const [signature, setSignature] = useState('');
  const [signing, setSigning] = useState(false);
  const reviewInProgress = projectStatusLabel === 'IN_REVIEW';
  const submitted = ['READY_FOR_REVIEW', 'RESUBMITTED'].includes(projectStatusLabel);
  const approved = projectStatusLabel === 'APPROVED';
  const closed = approved || ['ARCHIVED', 'MONITORING', 'REJECTED', 'CANCELLED'].includes(projectStatusLabel);
  const readySteps = trackableSteps.filter(step => step.missing === 0).length;
  const approvedSteps = trackableSteps.filter(step => step.status === 'APPROVED').length;
  const allApproved = trackableSteps.length > 0 && approvedSteps === trackableSteps.length;
  const incomplete = trackableSteps.length - readySteps;
  const assignmentLocked = disableAssignmentFields || !canSendForReview || reviewInProgress || submitted || closed;
  const blocked = sendForReviewDisabled ?? (!canSendForReview || !reviewerId || incomplete > 0);
  const selected = trackableSteps.find(step => step.stepId === sectionId);
  const section = sections.find(item => item.id === sectionId || item.name === sectionId);
  const ownerCanSubmit = canSendForReview && !submitted && !reviewInProgress && !closed;
  const reviewersById = new Map(reviewers.map(person => [person.id, person.email]));
  const status = projectStatusDisplay ?? displayLabel(projectStatusLabel);
  const base = '/projects/' + projectId;
  const showSubmitGate = !reviewInProgress && !closed && !submitted && blocked;
  const closeSection = () => { setSectionId(undefined); setSignature(''); setSigning(false); };
  return <div className="ndx-stack ndx-review">
    <section className="ndx-surface ndx-pad ndx-review-head">
      <div className="ndx-between">
        <h2>Review and approval flow</h2>
        <Status tone={approved ? 'success' : submitted || reviewInProgress ? 'pending' : closed ? 'neutral' : 'warning'}>{status}</Status>
      </div>
      <div className="ndx-review-summary">
        <div><small>Reviewer</small><Person name={reviewerId ? reviewersById.get(reviewerId) : undefined}/></div>
        <div><small>Approver</small><Person name={approverId ? reviewersById.get(approverId) : undefined}/></div>
        <div><small>Documentation</small><strong>{reviewInProgress || approved ? approvedSteps + ' of ' + trackableSteps.length + ' approved' : readySteps + ' of ' + trackableSteps.length + ' ready'}</strong></div>
      </div>
      <div className="ndx-between ndx-review-actions">
        {reviewInProgress ? <p>{allApproved
          ? 'All sections are approved. Record the final project decision.'
          :
          `${approvedSteps}/${trackableSteps.length} sections approved. Approve the remaining ${trackableSteps.length - approvedSteps} before approving the project.`}</p>
          : submitted && !canStartReview ? <p>The assigned reviewer needs to sign in and start this review.</p>
          : approved ? <p>Project approval recorded.</p>
          : !closed && !canSendForReview ? <p>The project owner submits this work for review.</p>
          : !closed && blocked ? <p>Complete the submission checks below.</p>
          : !closed ? <p>{submitted ? 'Ready to start review.' : 'Ready to send for review.'}</p> : null}
        <div className="ndx-actions">
          {approved && projectId && <WorkspaceLink to={base + '/compliance-package'} className="hz-button hz-button--primary">
            Prepare report <ArrowRight size={16}/>
          </WorkspaceLink>}
          {canSendForReview && !closed && !reviewInProgress && <Button onClick={onSendForReview} disabled={!isPaidPlan || blocked || pending}>
            {sendForReviewLabel}
          </Button>}
          {reviewInProgress && canRequestChanges && <Button variant="outline" onClick={onRequestChanges} disabled={!isPaidPlan || pending}>Request changes</Button>}
          {reviewInProgress && canApprove && <Button onClick={onApprove} disabled={!isPaidPlan || pending || !allApproved}>Approve project</Button>}
        </div>
      </div>
      {!isPaidPlan && !closed && <div className="ndx-notice">Reviews are available on paid plans.
        <button className="ndx-link" onClick={() => window.dispatchEvent(new Event('paywall'))}>See plans</button>
      </div>}
    </section>
    <div className="ndx-split ndx-review-body">
      <div className="ndx-stack">
        {showSubmitGate && <section className="ndx-surface ndx-pad ndx-review-gate">
          <h3>Before you ask for review</h3>
          {!reviewerId && <p>Choose a reviewer.</p>}
          {incomplete > 0 && <p>Complete {incomplete} {incomplete === 1 ? 'section' : 'sections'} below.</p>}
          {reviewerId && incomplete === 0 && <p>Check the submission details before sending this project.</p>}
        </section>}
        <section className="ndx-surface">
          <div className="ndx-section-heading"><h2>Documentation</h2>
            <small>{reviewInProgress || approved ? approvedSteps + ' approved' : readySteps + ' ready'}</small>
          </div>
          {trackableSteps.map(step => <button key={step.stepId} type="button" className="ndx-row ndx-review-row"
            onClick={() => setSectionId(step.stepId)} aria-haspopup="dialog">
            <FileText size={18} aria-hidden />
            <strong>{step.title}</strong>
            <Status tone={step.missing ? 'warning' : step.status === 'APPROVED' ? 'success' : 'pending'}>
              {step.missing ? step.missing + ' missing' : step.status === 'APPROVED' ? 'Approved' : 'Needs approval'}
            </Status>
            <ChevronRight size={16} aria-hidden />
          </button>)}
        </section>
      </div>
      <section className="ndx-surface ndx-pad ndx-stack">
        <h2>{ownerCanSubmit ? 'Assign reviewers' : 'Review details'}</h2>
        <label className="ndx-field">Reviewer
          <Select aria-label="Reviewer" disabled={assignmentLocked || pending} value={reviewerId ?? ''} onChange={event => onReviewerChange(event.target.value)}>
            <option value="">Select reviewer</option>
            {availableReviewers.map(person => <option value={person.id} key={person.id}>{person.email}</option>)}
          </Select>
        </label>
        {ownerCanSubmit && !availableReviewers.length && <small>Ask an organization admin to assign a reviewer.</small>}
        {ownerCanSubmit && canAssignSelf && userId && <button className="ndx-link self-start" onClick={() => onReviewerChange(userId)}>Assign yourself</button>}
        <label className="ndx-field">Approver (optional)
          <Select aria-label="Approver" disabled={assignmentLocked || pending} value={approverId ?? ''} onChange={event => onApproverChange(event.target.value)}>
            <option value="">None</option>
            {reviewers.map(person => <option value={person.id} key={person.id}>{person.email} · {displayLabel(person.role)}</option>)}
          </Select>
        </label>
        {ownerCanSubmit && <small>An organization admin can approve a project without an assigned approver.</small>}
        {(ownerCanSubmit || (submitted && canStartReview)) &&
          <label className="ndx-field">Review note (optional)
            <Textarea value={reviewMessage} onChange={event => setReviewMessage(event.target.value)} rows={3}
              disabled={pending} placeholder="Add context for the reviewer"/>
          </label>}
        {projectId && <WorkspaceLink className="ndx-row-action" to={base + '/messages'}>Project messages<ArrowRight size={15}/></WorkspaceLink>}
      </section>
    </div>
    {selected && <Dialog title={selected.title} className="ndx-dialog-wide" busy={sectionActionPending} onClose={closeSection}>
      <div className="ndx-between">
        <Status tone={selected.status === 'APPROVED' ? 'success' : selected.missing ? 'warning' : 'pending'}>{displayLabel(selected.status)}</Status>
        {projectId && <WorkspaceLink className="ndx-row-action" to={base + '/compliance-workspace?section=' + encodeURIComponent(section?.name ?? selected.stepId)}>
          {canCompleteSections ? 'Edit section' : 'Open section'} <ArrowRight size={15}/>
        </WorkspaceLink>}
      </div>
      <dl className="ndx-review-fields">
        {STEP_CONFIG.find(step => step.id === (section?.name ?? selected.stepId))?.fields.map(field => <div key={field.name}>
          <dt>{field.label}</dt>
          <dd>{String(section?.content[field.name] ?? '').trim() || 'Missing'}</dd>
        </div>)}
      </dl>
      {section?.artifacts?.map(file => <WorkspaceLink key={file.id} className="ndx-related" to={base + '/evidence#evidence-' + file.id}>
        <span>{file.originalName}<small>{displayLabel(file.status)}</small></span><ChevronRight size={16}/>
      </WorkspaceLink>)}
      {section?.statusEvents?.filter(event => event.note).map(event => <div key={event.id} className="ndx-inset">
        <strong>{event.actor?.email}</strong><p>{event.note}</p>
      </div>)}
      <div className="ndx-actions">
        {selected.missing === 0 && selected.status === 'DRAFT' && canCompleteSections && <Button
          disabled={sectionActionPending} onClick={() => onSectionWorkflowAction?.(selected.stepId, 'complete')}>Mark ready</Button>}
        {selected.status === 'COMPLETE' && canReviewSections && <Button
          disabled={sectionActionPending} onClick={() => onSectionWorkflowAction?.(selected.stepId, 'start-review')}>Start section review</Button>}
        {selected.status === 'IN_REVIEW' && canReviewSections && !signing && <Button onClick={() => setSigning(true)}>Approve section</Button>}
      </div>
      {signing && selected.status === 'IN_REVIEW' && <form className="ndx-evidence-fields" onSubmit={event => {
        event.preventDefault();
        if (signature.trim() && !sectionActionPending) onSectionWorkflowAction?.(selected.stepId, 'approve', signature.trim());
      }}>
        <label className="ndx-field">Signature
          <Input aria-label={selected.title + ' approval signature'} value={signature} required disabled={sectionActionPending}
            onChange={event => setSignature(event.target.value)} placeholder="Type your signature"/>
        </label>
        <div className="ndx-actions">
          <Button type="button" variant="outline" onClick={() => setSigning(false)} disabled={sectionActionPending}>Cancel</Button>
          <Button type="submit" disabled={sectionActionPending || !signature.trim()}>Approve section</Button>
        </div>
      </form>}
    </Dialog>}
  </div>;
}
