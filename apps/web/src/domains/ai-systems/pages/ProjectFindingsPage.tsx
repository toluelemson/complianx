import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ChevronRight, Flag } from 'lucide-react';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { EmptyState, Person, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { createProjectFinding, updateProjectFinding, type ProjectFinding } from '../api';
import { ComplianceList } from '../components/ComplianceList';
import { FindingWorkflow } from '../components/FindingWorkflow';
import { useProjectAssignees } from '../hooks/useProjectAssignees';
import { closedFinding, type ComplianceData, type WorkRow } from '../lib/compliance';

function findingTone(finding: ProjectFinding): WorkRow['tone'] {
  if (finding.status === 'RESOLVED') return 'success';
  if (finding.status === 'ACCEPTED_RISK') return 'neutral';
  if (finding.status === 'READY_FOR_REVIEW') return 'pending';
  return ['CRITICAL', 'HIGH'].includes(finding.severity) ? 'danger' : 'warning';
}

export function ProjectFindingsPage(data: ComplianceData) {
  const { project, findings } = data;
  const rows = findings.map(finding => ({
    id: finding.id, title: finding.description, priority: finding.severity,
    subtitle: displayLabel(finding.severity) + ' severity · ' + (finding.obligation?.obligation?.title ?? displayLabel(finding.source)),
    owner: finding.owner, status: displayLabel(finding.status), tone: findingTone(finding),
  }));
  return <ComplianceList projectId={project.id} items={rows} view="findings"
    empty={<EmptyState icon={Flag} title="No findings yet">
      <p>Record a problem here or from the requirement it affects.</p>
    </EmptyState>}
    detail={id => <FindingDetail key={id} {...data} finding={findings.find(item => item.id === id)!}/>}
  />;
}

export function NewFinding({ project, requirements, requirementId, close, open, refresh }: ComplianceData & {
  requirementId: string;
  close: () => void;
  open: (id: string) => void;
}) {
  const [description, setDescription] = useState('');
  const [obligationId, setObligationId] = useState(requirementId);
  const [severity, setSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [ownerId, setOwnerId] = useState(requirements.find(item => item.id === requirementId)?.owner?.id ?? '');
  const members = useProjectAssignees(project);
  const create = useMutation({
    mutationFn: () => createProjectFinding(project.id, {
      source: 'MANUAL_REVIEW', severity, description: description.trim(), obligationId: obligationId || undefined,
      ownerId: ownerId || undefined,
    }),
    onSuccess: async finding => { await refresh(); close(); open(finding.id); },
  });
  return <Dialog title="Add finding" onClose={close} busy={create.isPending}>
    <form className="ndx-form-grid" onSubmit={event => {
      event.preventDefault();
      if (description.trim() && !create.isPending) create.mutate();
    }}>
      <label className="ndx-field ndx-wide">Problem
        <Textarea value={description} placeholder="Describe the problem and what needs fixing" required
          disabled={create.isPending} onChange={event => setDescription(event.target.value)} />
      </label>
      <label className="ndx-field ndx-wide">Related requirement
        <Select value={obligationId} disabled={create.isPending} onChange={event => setObligationId(event.target.value)}>
          <option value="">Link later</option>
          {requirements.filter(item => item.status !== 'NOT_APPLICABLE').map(item =>
            <option key={item.id} value={item.id}>{item.obligation.title}</option>)}
        </Select>
      </label>
      <label className="ndx-field">Owner
        <Select value={ownerId} disabled={create.isPending} onChange={event => setOwnerId(event.target.value)}>
          <option value="">Unassigned</option>
          {members.map(member => <option key={member.id} value={member.id}>{member.email}</option>)}
        </Select>
      </label>
      <label className="ndx-field">Severity
        <Select value={severity} disabled={create.isPending} onChange={event => setSeverity(event.target.value as typeof severity)}>
          {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(value => <option key={value} value={value}>{displayLabel(value)}</option>)}
        </Select>
      </label>
      {create.isError && <p role="alert" className="ndx-notice ndx-wide">Could not add this finding. Try again.</p>}
      <div className="ndx-actions ndx-wide">
        <Button type="button" variant="outline" disabled={create.isPending} onClick={close}>Cancel</Button>
        <Button type="submit" disabled={!description.trim() || create.isPending}>{create.isPending ? 'Adding…' : 'Add problem'}</Button>
      </div>
    </form>
  </Dialog>;
}

function FindingDetail({ finding, ...data }: ComplianceData & { finding: ProjectFinding }) {
  const { project, requirements, refresh, canEdit, canReview } = data;
  const members = useProjectAssignees(project);
  const requirement = requirements.find(item => item.id === finding.obligationId);
  const update = useMutation({
    mutationFn: (input: { ownerId?: string; obligationId?: string }) => updateProjectFinding(project.id, finding.id, input),
    onSuccess: refresh,
  });
  const editable = canEdit && !closedFinding(finding);
  return <div className="ndx-detail-body">
    <div className="ndx-between">
      <Status tone={findingTone(finding)}>{displayLabel(finding.status)}</Status>
      <small>{displayLabel(finding.severity)} severity · {displayLabel(finding.source)}</small>
    </div>
    {editable && members.length > 0 ? <label className="ndx-field">Owner
      <Select value={finding.owner?.id ?? ''} disabled={update.isPending} onChange={event => update.mutate({ownerId: event.target.value})}>
        <option value="" disabled>Unassigned</option>
        {finding.owner && !members.some(member => member.id === finding.owner?.id) && <option value={finding.owner.id}>{finding.owner.email}</option>}
        {members.map(member => <option value={member.id} key={member.id}>{member.email}</option>)}
      </Select>
    </label> : <Person name={finding.owner?.email}/>}
    {requirement ? <WorkspaceLink className="ndx-related" to={`/projects/${project.id}/requirements#requirement-${requirement.id}`}>
      <span>{requirement.obligation.title}<small>{requirement.obligation.aiActArticle ?? requirement.obligation.legalReference}</small></span><ChevronRight size={16}/>
    </WorkspaceLink> : finding.obligationId ? <p className="ndx-notice">
      {finding.obligation?.obligation?.title} belongs to an earlier assessment.
      <WorkspaceLink className="ndx-link" to={`/projects/${project.id}/classification`}>Review changes</WorkspaceLink>
    </p> : editable && <label className="ndx-field">Link a requirement to record a fix
      <Select value="" disabled={update.isPending} onChange={event => update.mutate({obligationId: event.target.value})}>
        <option value="" disabled>Select a requirement</option>
        {requirements.filter(item => item.status !== 'NOT_APPLICABLE').map(item =>
          <option value={item.id} key={item.id}>{item.obligation.title}</option>)}
      </Select>
    </label>}
    {update.isError && <p role="alert" className="ndx-notice">Could not update this finding. Try again.</p>}
    <FindingWorkflow projectId={project.id} finding={finding} canEdit={canEdit} canReview={canReview} refresh={refresh}/>
  </div>;
}
