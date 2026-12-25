import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useAuth } from '@/app/providers/AuthContext';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import {
  createRemediationAction, listObligationEvidence, updateProjectFinding, updateRemediationAction,
  type ProjectFinding, type ObligationEvidenceLink,
} from '../api';
import { DOCUMENT_LABELS } from '../constants/documents';
import { closedFinding } from '../lib/compliance';
import { supportingEvidence, evidenceState } from '../lib/requirement-workflow';

const actions: Record<string, Record<string, string>> = {
  OPEN: { ACKNOWLEDGED: 'Acknowledge problem' },
  ACKNOWLEDGED: { IN_REMEDIATION: 'Start fixing' },
  REOPENED: { IN_REMEDIATION: 'Start fixing' },
  IN_REMEDIATION: { READY_FOR_REVIEW: 'Ask for review' },
  READY_FOR_REVIEW: { RESOLVED: 'Mark as fixed', ACCEPTED_RISK: 'Accept risk', IN_REMEDIATION: 'Return for changes' },
  RESOLVED: { REOPENED: 'Reopen problem' },
  ACCEPTED_RISK: { REOPENED: 'Reopen problem' },
};

function fileName(link: ObligationEvidenceLink) {
  const type = link.document?.type;
  return link.artifact?.originalName ?? (type && (DOCUMENT_LABELS[type] ?? type)) ?? 'Linked evidence';
}
function complete(status: string) {
  return ['COMPLETED', 'DONE'].includes(status);
}
function errorMessage(error: unknown) {
  return isAxiosError(error) && typeof error.response?.data?.message === 'string'
    ? error.response.data.message : 'Could not save your changes. Try again.';
}

export function FindingWorkflow({
  projectId, finding, canEdit, canReview, refresh,
}: {
  projectId: string;
  finding: ProjectFinding;
  canEdit: boolean;
  canReview: boolean;
  refresh: () => Promise<void>;
}) {
  const { activeCompanyId } = useAuth();
  const [summary, setSummary] = useState(finding.resolutionSummary ?? '');
  const [decision, setDecision] = useState('');
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const closed = closedFinding(finding);
  const reviewing = finding.status === 'READY_FOR_REVIEW';
  const fixing = finding.status === 'IN_REMEDIATION';
  const evidence = useQuery({
    queryKey: ['obligationEvidence', projectId, finding.obligationId, activeCompanyId],
    queryFn: () => listObligationEvidence(projectId, finding.obligationId!),
    enabled: Boolean(finding.obligationId && activeCompanyId),
  });
  const proof = supportingEvidence(evidence.data ?? []).links.filter(link => evidenceState(link) === 'Approved');
  const ready = finding.actions.length > 0 && finding.actions.every(action =>
    complete(action.status) && proof.some(link => link.id === action.closureEvidenceId));
  const mutation = useMutation({
    mutationFn: (command: { status?: string; create?: boolean }) => {
      if (command.create && finding.obligationId)
        return createRemediationAction(projectId, finding.obligationId, {
          title: title.trim(), findingId: finding.id, ownerId: finding.owner?.id,
        });
      return updateProjectFinding(projectId, finding.id, {
        status: command.status,
        resolutionSummary: summary.trim() || undefined,
        reviewerDecision: ['RESOLVED', 'ACCEPTED_RISK'].includes(command.status ?? '') ? decision.trim() : undefined,
      });
    },
    onSuccess: async () => {
      setAdding(false);
      setTitle('');
      setDecision('');
      await refresh();
    },
  });
  const transitions = Object.entries(actions[finding.status] ?? {}).filter(([state]) =>
    canEdit && (!['RESOLVED', 'ACCEPTED_RISK'].includes(state) || canReview));
  return <>
    {finding.obligationId && <section className="ndx-detail-section">
      <div className="ndx-between">
        <h3>Corrective actions <span className="ndx-count">{finding.actions.length}</span></h3>
        {canEdit && !closed && !reviewing && !adding && <button className="ndx-link" onClick={() => setAdding(true)}>Add a fix</button>}
      </div>
      {adding && <form className="ndx-evidence-fields ndx-inset" onSubmit={event => {
        event.preventDefault();
        if (title.trim() && !mutation.isPending) mutation.mutate({create: true});
      }}>
        <label className="ndx-field">Action to fix it
          <Input value={title} required onChange={event => setTitle(event.target.value)} />
        </label>
        <div className="ndx-actions">
          <Button type="button" size="sm" variant="outline" disabled={mutation.isPending} onClick={() => setAdding(false)}>Cancel</Button>
          <Button type="submit" size="sm" disabled={mutation.isPending || !title.trim()}>Add fix</Button>
        </div>
      </form>}
      {evidence.isError && <p className="ndx-notice" role="alert">Could not load evidence.
        <button className="ndx-link" onClick={() => void evidence.refetch()}>Retry</button>
      </p>}
      {finding.actions.map(action => <Fix key={action.id} action={action} projectId={projectId}
        canEdit={canEdit && !closed && !reviewing} canReview={canReview} proof={proof} refresh={refresh}/>)}
      {!closed && canEdit && !proof.length && <p className="ndx-muted">Link approved supporting evidence to the <WorkspaceLink
        className="ndx-link" to={`/projects/${projectId}/requirements#requirement-${finding.obligationId}`}>requirement</WorkspaceLink> before submitting a fix.</p>}
    </section>}
    <section className="ndx-detail-section">
      {fixing && canEdit ? <label className="ndx-field">How it was fixed
        <Textarea value={summary} onChange={event => setSummary(event.target.value)}/>
      </label> : finding.resolutionSummary && <><h3>Resolution</h3><p>{finding.resolutionSummary}</p></>}
      {finding.reviewerDecision && <><h3>Reviewer’s decision</h3><p>{finding.reviewerDecision}</p></>}
      {canReview && reviewing && <label className="ndx-field">Reviewer’s decision
        <Textarea value={decision} onChange={event => setDecision(event.target.value)}/>
      </label>}
      {fixing && !ready && canEdit && <small>Complete every fix with approved evidence before requesting review.</small>}
      {reviewing && !canReview && <small>Waiting for a reviewer’s decision.</small>}
      {transitions.length > 0 && <div className="flex flex-wrap gap-2">
        {transitions.map(([status, label], index) => <Button key={status} variant={index ? 'outline' : 'default'} size="sm"
          disabled={mutation.isPending || (status === 'READY_FOR_REVIEW' && (!ready || !summary.trim()))
            || (['RESOLVED', 'ACCEPTED_RISK'].includes(status) && (!decision.trim() || !ready))}
          onClick={() => mutation.mutate({ status })}>{label}</Button>)}
      </div>}
      {mutation.isError && <p role="alert" className="ndx-notice">{errorMessage(mutation.error)}</p>}
    </section>
  </>;
}

function Fix({ action, projectId, canEdit, canReview, proof, refresh }: {
  action: ProjectFinding['actions'][number];
  projectId: string;
  canEdit: boolean;
  canReview: boolean;
  proof: ObligationEvidenceLink[];
  refresh: () => Promise<void>;
}) {
  const [evidenceId, setEvidenceId] = useState(action.closureEvidenceId ?? '');
  const [notes, setNotes] = useState(action.closureNotes ?? '');
  const [editing, setEditing] = useState(false);
  const approved = complete(action.status);
  const submitted = action.status === 'READY_FOR_REVIEW';
  const link = proof.find(item => item.id === action.closureEvidenceId);
  const save = useMutation({
    mutationFn: (status: string) => updateRemediationAction(projectId, action.id, {
      status,
      ...(status === 'READY_FOR_REVIEW' ? { closureEvidenceId: evidenceId, closureNotes: notes.trim() } : {}),
    }),
    onSuccess: async () => { setEditing(false); await refresh(); },
  });
  return <article className="ndx-inset ndx-evidence-fields">
    <strong>{action.title}</strong>
    <Status tone={approved ? 'success' : submitted ? 'pending' : 'neutral'}>{approved ? 'Complete' : displayLabel(action.status)}</Status>
    {action.closureNotes && <p>{action.closureNotes}</p>}
    {link ? <WorkspaceLink className="ndx-link" to={link.artifact
      ? `/projects/${projectId}/evidence#evidence-${link.artifact.id}`
      : `/projects/${projectId}/compliance-package?doc=${link.document?.id}`}>{fileName(link)}</WorkspaceLink>
      : action.closureEvidenceId && <small>Replace the proof with current, approved evidence.</small>}
    {canEdit && !editing && (!submitted && !approved || !link) && <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
      {action.closureEvidenceId ? 'Update proof' : 'Add proof'}
    </Button>}
    {canEdit && editing && <fieldset className="ndx-evidence-fields" disabled={save.isPending}>
      <label className="ndx-field">Proof the fix worked
        <Select value={evidenceId} onChange={event => setEvidenceId(event.target.value)}>
          <option value="">Select approved evidence</option>
          {proof.map(item => <option value={item.id} key={item.id}>{fileName(item)}</option>)}
        </Select>
      </label>
      <label className="ndx-field">Notes about the fix
        <Textarea rows={2} value={notes} onChange={event => setNotes(event.target.value)}/>
      </label>
      <div className="ndx-actions">
        <Button size="sm" variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
        <Button size="sm" disabled={!proof.some(item => item.id === evidenceId) || !notes.trim()}
          onClick={() => save.mutate('READY_FOR_REVIEW')}>Ask for a review</Button>
      </div>
    </fieldset>}
    {submitted && canReview && !editing && <Button size="sm" disabled={save.isPending || !link} onClick={() => save.mutate('COMPLETED')}>Approve fix</Button>}
    {save.isError && <p className="ndx-notice" role="alert">{errorMessage(save.error)}</p>}
  </article>;
}
