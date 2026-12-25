import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import { ArrowRight, Download, FileText } from 'lucide-react';
import type { DocumentFileFormat, ProjectListItem } from '@complianx/contracts/ai-systems';
import { AppShell } from '@/app/layout/AppShell';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useListFilters, useListScroll } from '@/app/layout/useWorkspaceOrigin';
import { useAuth } from '@/app/providers/AuthContext';
import { Dialog } from '@/shared/components/ui/dialog';
import { PreviewContent } from '../components/FilePreview';
import { DocumentReviewPanel } from '../components/DocumentReviewPanel';
import { Button } from '@/shared/components/ui/button';
import { Select } from '@/shared/components/ui/select';
import { EmptyState, SearchBox, Status } from '@/shared/components/ui/workspace';
import { trackMarketingEvent } from '@/platform/analytics/marketing';
import { downloadDocument, listProjects } from '../api';
import { DOCUMENT_LABELS } from '../constants/documents';
import { downloadEvidence } from '../lib/download-evidence';

type DocumentItem = ProjectListItem['documents'][number];
const labels = {
  APPROVED: 'Ready', DRAFT: 'Draft', IN_REVIEW: 'In review', REJECTED: 'Rejected', SUPERSEDED: 'Older version', ARCHIVED: 'Archived', FAILED: 'Needs attention',
};
function getStatus(document: DocumentItem): keyof typeof labels {
  if (document.lifecycleStatus && document.lifecycleStatus !== 'CURRENT') return document.lifecycleStatus;
  return document.approvalState ?? 'DRAFT';
}

export default function DocumentsPage() {
  const { token, initializing, activeCompanyId, user } = useAuth();
  const { params, filter } = useListFilters();
  const search = params.get('search') ?? '';
  const system = params.get('system') ?? '';
  const status = params.get('status') ?? '';
  const query = useQuery({
    queryKey: ['projects', activeCompanyId],
    enabled: Boolean(token && activeCompanyId),
    queryFn: listProjects,
  });
  const download = useMutation({
    mutationFn: downloadEvidence,
    onSuccess: () => { trackMarketingEvent('package_downloaded'); },
  });
  useListScroll(query.isSuccess);
  const projects = query.data ?? [];
  const documents = projects.flatMap(project => project.documents.map(doc => ({
    ...doc, project, label: DOCUMENT_LABELS[doc.type] ?? doc.type, status: getStatus(doc),
  }))).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const selected = documents.find(doc => doc.id === params.get('version'));
  const formatDownload = useMutation({ mutationFn: async ({ id, type, version, format }: {id: string; type: string; version?: number; format: DocumentFileFormat}) => {
    const url = URL.createObjectURL(await downloadDocument(id, format));
    const link = document.createElement('a'); link.href = url; link.download = `${type}-v${version ?? 1}.${format}`;
    try { link.click(); } finally { URL.revokeObjectURL(url); }
  }});
  const results = documents.filter(doc =>
    (!system || doc.project.id === system) &&
    (!status || doc.status === status) &&
    (doc.label + ' ' + doc.project.name).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  if (!initializing && !token) return <Navigate to="/login" replace />;

  return (
    <AppShell title="Document library">
      <section className="ndx-surface" aria-label="Documents">
        <div className="ndx-toolbar">
          <SearchBox label="Find a document" value={search} onChange={value => filter('search', value)}/>
          <Select aria-label="Filter by system" value={system} onChange={event => filter('system', event.target.value)}>
            <option value="">All systems</option>
            {projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
          </Select>
          <Select aria-label="Document status" value={status} onChange={event => filter('status', event.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
        </div>
        {query.isPending ? <p className="ndx-pad" role="status">Loading documents…</p>
          : query.isError ? <p className="ndx-pad" role="alert">Could not load documents. <button className="ndx-link" onClick={() => void query.refetch()}>Retry</button></p>
          : !results.length ? <EmptyState title={documents.length ? 'No documents match your search.' : 'No documents yet'} icon={FileText}>
            {!documents.length && <>
              <p>Generate documents in a system’s Report stage.</p>
              <Button asChild variant="outline"><Link to="/dashboard">Choose a system</Link></Button>
            </>}
          </EmptyState> : <>
          <div className="ndx-column-head ndx-document-row">
            <span>Document</span><span>AI system</span><span>Status</span><span>Action</span>
          </div>
          {results.map(doc => {
            const project = `/projects/${doc.project.id}`;
            const report = project + '/compliance-package?doc=' + encodeURIComponent(doc.id);
            return <div key={doc.id} className="ndx-row ndx-document-row">
              <div>
                <strong>{doc.label}</strong>
                <small>Version {doc.version ?? 1} · {new Date(doc.createdAt).toLocaleDateString()}</small>
              </div>
              <WorkspaceLink to={project} aria-label={'AI system: ' + doc.project.name}>{doc.project.name}</WorkspaceLink>
              <Status tone={doc.status === 'APPROVED' ? 'success' : doc.status === 'FAILED' ? 'danger' : 'neutral'}>
                {labels[doc.status]}
              </Status>
              <div className="ndx-actions">
                <button type="button" className="ndx-row-action" onClick={() => filter('version', doc.id)}>Open document<ArrowRight size={16}/></button>
                {doc.project.viewerRole === 'OWNER' && doc.status !== 'SUPERSEDED' && (
                  <WorkspaceLink className="ndx-link" to={report + '&mode=generate'}>Regenerate</WorkspaceLink>
                )}
                <Button type="button" size="sm" variant="outline" aria-label={`Download ${doc.label} version ${doc.version ?? 1}`}
                  disabled={download.isPending || doc.status === 'FAILED'} onClick={() => download.mutate(doc)}>
                  <Download size={15}/>Download
                </Button>
                {download.isError && download.variables?.id === doc.id && <p role="alert">Unable to download. Try again.</p>}
              </div>
            </div>;
          })}
        </>}
      </section>
      {selected && <Dialog key={selected.id} title={selected.label} onClose={() => filter('version','')} className="ndx-dialog-wide">
        {selected.lifecycleStatus !== 'FAILED' && <PreviewContent file={selected} name={selected.label}/>}
        <DocumentReviewPanel document={selected} versions={selected.project.documents} projectId={selected.project.id}
          companyId={activeCompanyId} isOwner={selected.project.viewerRole === 'OWNER'}
          canReview={['REVIEWER','APPROVER'].includes(selected.project.viewerRole) || Boolean(user?.companies?.some(m => m.companyId === activeCompanyId && m.role === 'ADMIN'))}
          onDownload={format => formatDownload.mutate({...selected, format})}/>
        {formatDownload.isError && <p role="alert">Could not download this version.</p>}
      </Dialog>}
    </AppShell>
  );
}
