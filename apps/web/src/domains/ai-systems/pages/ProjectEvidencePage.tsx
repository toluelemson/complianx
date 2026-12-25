import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ChevronRight, Paperclip, TriangleAlert } from 'lucide-react';
import type { ProjectDetail, SectionArtifactItem } from '@complianx/contracts/ai-systems';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Select } from '@/shared/components/ui/select';
import { EmptyState, Person, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { linkObligationEvidence, type ObligationEvidenceLink, type ProjectObligation } from '../api';
import { ComplianceList } from '../components/ComplianceList';
import { Discussion } from '../components/Discussion';
import { sectionTitle } from '../constants/steps';
import { EvidenceFields } from '../components/EvidenceUpload';
import { useEvidenceUpload } from '../hooks/useEvidenceUpload';
import { FileActions } from '../components/FilePreview';
import { EvidenceReview } from '../components/RequirementEvidence';
import { fileStatus, projectFiles, type ComplianceData, type WorkRow } from '../lib/compliance';

function fileTone(status: string): WorkRow['tone'] {
  if (status === 'Approved') return 'success';
  if (status === 'Needs review') return 'pending';
  if (status === 'Rejected') return 'danger';
  return 'warning';
}

function linkedTo(item: ProjectObligation, id: string) {
  return item.evidence?.find(link => link.artifactId === id);
}

export function ProjectEvidencePage(data: ComplianceData) {
  const { project, requirements } = data;
  const [now] = useState(() => Date.now());
  const files = projectFiles(project).sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const rows = files.map(file => {
    const status = fileStatus(file, now);
    return {
      id: file.id, title: file.originalName, owner: file.uploadedBy, status, tone: fileTone(status),
      subtitle: [file.citationKey, file.source, sectionTitle(file.section)].filter(Boolean).join(' · '),
      count: requirements.filter(item => linkedTo(item, file.id)).length,
    };
  });
  const expired = rows.filter(row => row.status === 'Expired').length;
  const rejected = rows.filter(row => row.status === 'Rejected').length;
  const soon = files.filter(file => {
    const days = file.expiresAt ? (Date.parse(file.expiresAt) - now) / 86400000 : null;
    return days !== null && days > 0 && days <= 30;
  }).length;
  const alerts = [
    expired && expired + ' expired',
    rejected && rejected + ' rejected',
    soon && soon + ' expiring in the next 30 days',
  ].filter(Boolean);

  return <>
    {alerts.length > 0 && <div className="ndx-notice ndx-warning"><TriangleAlert size={18}/><span>Files to check · {alerts.join(' · ')}</span></div>}
    <ComplianceList projectId={project.id} items={rows} view="evidence"
      empty={<EmptyState icon={Paperclip} title="No evidence yet">
        <p>Upload a file here or attach one directly to a requirement.</p>
      </EmptyState>}
      detail={id => <FileDetail {...data} key={id} file={files.find(file => file.id === id)!} now={now}/>}
    />
  </>;
}

export function UploadEvidence({ project, close, open, refresh }: {
  project: ProjectDetail;
  close: () => void;
  open: (id: string) => void;
  refresh: () => Promise<void>;
}) {
  const entry = useEvidenceUpload(project);
  const upload = useMutation({
    mutationFn: entry.upload,
    onSuccess: async file => { await refresh(); close(); open(file.id); },
  });
  return <Dialog title="Upload evidence" onClose={close} busy={upload.isPending}>
    <form className="ndx-evidence-fields" onSubmit={event => {
      event.preventDefault();
      if (entry.ready && !upload.isPending) upload.mutate();
    }}>
      <EvidenceFields entry={entry} disabled={upload.isPending}/>
      {upload.isError && <p role="alert" className="ndx-notice">Could not upload this file. Check its format and try again.</p>}
      <div className="ndx-actions">
        <Button type="button" variant="outline" onClick={close} disabled={upload.isPending}>Cancel</Button>
        <Button type="submit" disabled={!entry.ready || upload.isPending}>{upload.isPending ? 'Uploading…' : 'Upload file'}</Button>
      </div>
    </form>
  </Dialog>;
}

function FileDetail({ file, now, project, requirements, canEdit, canReview, refresh }: ComplianceData & {
  file: SectionArtifactItem & { section: string };
  now: number;
}) {
  const status = fileStatus(file, now);
  const linked = requirements.filter(item => linkedTo(item, file.id));
  const remaining = requirements.filter(item => item.status !== 'NOT_APPLICABLE' && !linkedTo(item, file.id));
  const section = project.sections?.find(section => section.name === file.section);
  const canRead = ['OWNER', 'REVIEWER', 'APPROVER'].includes(project.viewerRole ?? '');
  return <div className="ndx-detail-body">
    <div className="ndx-between">
      <Status tone={fileTone(status)}>{status}</Status>
      <small>{file.citationKey} · v{file.version}</small>
    </div>
    {canRead && <FileActions file={file} name={file.originalName}/>}
    {file.description && <p>{file.description}</p>}
    <dl className="ndx-file-facts">
      <div><dt>Uploaded by</dt><dd><Person name={file.uploadedBy?.email} label="Unknown"/></dd></div>
      <div><dt>Uploaded</dt><dd>{new Date(file.createdAt).toLocaleDateString()}</dd></div>
      <div><dt>Section</dt><dd>{sectionTitle(file.section)}</dd></div>
      {file.source && <div><dt>Source</dt><dd>{file.source}</dd></div>}
      {file.validFrom && <div><dt>Valid from</dt><dd>{new Date(file.validFrom).toLocaleDateString()}</dd></div>}
      <div><dt>Expiry</dt><dd>{file.expiresAt ? new Date(file.expiresAt).toLocaleDateString() : 'No expiry'}</dd></div>
      {file.reviewedBy && <div><dt>Reviewed by</dt><dd>{file.reviewedBy.email}</dd></div>}
    </dl>
    {file.provenanceNote && <p>{file.provenanceNote}</p>}
    {file.reviewComment && <p className="ndx-inset">{file.reviewComment}</p>}
    {canReview && <EvidenceReview artifactId={file.id} status={file.status} comment={file.reviewComment} refresh={refresh}/>}
    <section className="ndx-detail-section">
      <h3>Linked requirements <span className="ndx-count">{linked.length}</span></h3>
      {linked.map(item => <WorkspaceLink key={item.id} className="ndx-related" to={`/projects/${project.id}/requirements#requirement-${item.id}`}>
        <span>{item.obligation.title}<small>{displayLabel(linkedTo(item, file.id)?.linkType)}</small></span><ChevronRight size={16}/>
      </WorkspaceLink>)}
      {!linked.length && <small>Choose the requirements this file supports.</small>}
      {canEdit && remaining.length > 0 && <LinkFile projectId={project.id} fileId={file.id} requirements={remaining} refresh={refresh} status={status}/>}
      {!requirements.length && <WorkspaceLink className="ndx-link" to={`/projects/${project.id}/classification`}>Open assessment</WorkspaceLink>}
    </section>
    <Discussion project={project} sectionId={section?.id} target={{ linkedEntityType: 'ARTIFACT', linkedEntityId: file.id }}/>
  </div>;
}

function LinkFile({ projectId, fileId, requirements, refresh, status }: {
  projectId: string;
  fileId: string;
  requirements: ProjectObligation[];
  refresh: () => Promise<void>;
  status: string;
}) {
  const [checked, setChecked] = useState<string[]>([]);
  const [linkType, setLinkType] = useState<ObligationEvidenceLink['linkType']>('SUPPORTING');
  const disabled = linkType !== 'REFERENCE' && !['Approved', 'Needs review'].includes(status);
  const link = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map(id => linkObligationEvidence(projectId, id, { artifactId: fileId, linkType })));
      return ids.filter((_, index) => results[index].status === 'rejected');
    },
    onSuccess: async failed => { setChecked(failed); await refresh(); },
  });
  const selected = requirements.filter(item => checked.includes(item.id)).map(item => item.id);
  return <details>
    <summary className="ndx-link">Link to requirements</summary>
    <fieldset className="ndx-evidence-fields" disabled={link.isPending}>
      <label className="ndx-field">Evidence type
        <Select value={linkType} onChange={event => setLinkType(event.target.value as typeof linkType)}>
          <option value="SUPPORTING">Supporting</option>
          <option value="PRIMARY">Primary</option>
          <option value="REFERENCE">Reference only</option>
        </Select>
      </label>
      <div className="ndx-check-list">
        {requirements.map(item => <label key={item.id}>
          <input type="checkbox" checked={selected.includes(item.id)} onChange={event => {
            link.reset();
            setChecked(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id));
          }}/>
          <span>{item.obligation.title}<small>{item.obligation.aiActArticle ?? item.obligation.legalReference}</small></span>
        </label>)}
      </div>
      {disabled && <small>Use a current file for supporting evidence or select Reference only.</small>}
      {link.data?.length ? <p role="alert" className="ndx-notice">Could not link {link.data.length} selected {link.data.length === 1 ? 'requirement' : 'requirements'}. Retry the remaining links.</p> : null}
      <div className="ndx-actions">
        <Button size="sm" disabled={disabled || !selected.length || link.isPending} onClick={() => link.mutate(selected)}>
          {link.isPending ? 'Linking…' : 'Link evidence'}
        </Button>
      </div>
    </fieldset>
  </details>;
}
