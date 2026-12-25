import { useLocation, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Download, FileText, Plus, RotateCw } from 'lucide-react';
import type { DocumentFileFormat, DocumentItem, ProjectDetail } from '@complianx/contracts/ai-systems';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { EmptyState, Status } from '@/shared/components/ui/workspace';
import { displayLabel } from '@/shared/utilities/display';
import { downloadDocument, downloadProjectDocuments, getGenerationReadiness, getProjectDocuments } from '../api';
import { DOCUMENT_GENERATION_OPTIONS, DOCUMENT_LABELS } from '../constants/documents';
import { useProjectDocuments } from '../hooks/useProjectDocuments';
import { useRefreshCompliance } from '../lib/compliance';
import { PreviewContent } from './FilePreview';
import { DocumentReviewPanel } from './DocumentReviewPanel';
import { DocumentGenerationProgress } from './DocumentGenerationProgress';
import { DocumentReadinessPanel } from './DocumentReadinessPanel';
import { Discussion } from './Discussion';
import '@/styles/report.css';
import '@/styles/assessment.css';
import '@/styles/compliance.css';

function name(doc: DocumentItem) {
  return DOCUMENT_LABELS[doc.type] ?? doc.type;
}

function DocumentStatus({ doc }: { doc: DocumentItem }) {
  if (doc.lifecycleStatus === 'FAILED') return <Status tone="danger">Needs attention</Status>;
  if (doc.lifecycleStatus === 'SUPERSEDED') return <Status>Older version</Status>;
  if (doc.lifecycleStatus === 'ARCHIVED') return <Status>Archived</Status>;
  if (doc.approvalState === 'IN_REVIEW') return <Status tone="pending">In review</Status>;
  if (doc.approvalState === 'REJECTED') return <Status tone="danger">Rejected</Status>;
  if (doc.approvalState === 'APPROVED') return <Status tone="success">Approved</Status>;
  return <Status tone="pending">Draft</Status>;
}

function DocumentDialog({ project, doc, versions, close, generate }: {
  project: ProjectDetail; doc: DocumentItem; versions: DocumentItem[]; close: () => void; generate: () => void;
}) {
  const { activeCompanyId, user } = useAuth();
  const download = useMutation({ mutationFn: async (format: DocumentFileFormat) => {
    const url = URL.createObjectURL(await downloadDocument(doc.id, format));
    const link = document.createElement('a'); link.href = url;
    link.download = `${doc.type}-v${doc.version ?? 1}.${format}`;
    try { link.click(); } finally { URL.revokeObjectURL(url); }
  }});
  const canApprove = ['REVIEWER', 'APPROVER'].includes(project.viewerRole ?? '') ||
    user?.companies?.some(membership => membership.companyId === activeCompanyId && membership.role === 'ADMIN');
  const canGenerate = project.viewerRole === 'OWNER' && DOCUMENT_GENERATION_OPTIONS.some(option => option.type === doc.type);
  return <Dialog title={name(doc)} onClose={close} className="ndx-dialog-wide">
    <div className="ndx-between">
      <small>Version {doc.version ?? 1} · {new Date(doc.createdAt).toLocaleString()}</small>
      <DocumentStatus doc={doc}/>
    </div>
    {doc.lifecycleStatus === 'FAILED' ? <p className="ndx-notice" role="alert">Generation failed. Check project details and generate another version.</p>
      : <PreviewContent file={doc} name={name(doc)}/>}
    <div className="ndx-actions">
      {canGenerate && <Button variant="outline" size="sm" onClick={generate}><RotateCw size={15}/>Generate new version</Button>}
    </div>
    {doc.lifecycleStatus !== 'FAILED' && <DocumentReviewPanel document={doc} versions={versions}
      projectId={project.id} companyId={activeCompanyId} isOwner={project.viewerRole === 'OWNER'}
      canReview={Boolean(canApprove)} onDownload={format => download.mutate(format)}/>}
    {download.isError && <p role="alert" className="ndx-notice">Could not download this version. Try again.</p>}
    {doc.provenanceStatus && <small>Provenance · {displayLabel(doc.provenanceStatus)}</small>}
    <details className="ndx-document-discussion"><summary>Discussion</summary>
      <Discussion project={project} target={{ linkedEntityType: 'DOCUMENT', linkedEntityId: doc.id }}/>
    </details>
  </Dialog>;
}

export function ProjectDocuments({ project, embedded = false }: { project: ProjectDetail; embedded?: boolean }) {
  const { activeCompanyId, token } = useAuth();
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const selected = params.get('doc');
  const owner = project.viewerRole === 'OWNER';
  const generating = owner && params.get('mode') === 'generate';
  const query = useQuery({
    queryKey: ['documents', project.id, activeCompanyId],
    queryFn: () => getProjectDocuments(project.id),
    enabled: Boolean(activeCompanyId && token),
  });
  const files = (query.data ?? []).slice().sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const doc = files.find(item => item.id === selected);
  const refresh = useRefreshCompliance(project.id);
  const runs = useProjectDocuments(project.id, token, owner, false, activeCompanyId ?? undefined, undefined, refresh);

  const current = files.filter(item => item.lifecycleStatus !== 'SUPERSEDED');
  const older = files.filter(item => item.lifecycleStatus === 'SUPERSEDED');
  const zip = useMutation({
    mutationFn: async () => {
      const blob = await downloadProjectDocuments(project.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'project-' + project.id + '-documents.zip';
      try { link.click(); } finally { URL.revokeObjectURL(url); }
    },
  });
  function show(id?: string, generate = false) {
    const next = new URLSearchParams(params);
    next.delete('doc');
    next.delete('mode');
    if (id) next.set('doc', id);
    if (generate) next.set('mode','generate');
    setParams(next, { replace: true, state });
  }
  function row(item: DocumentItem) {
    return <button className="ndx-row ndx-doc-row" type="button" onClick={() => show(item.id)} key={item.id} aria-haspopup="dialog">
      <FileText size={18} aria-hidden />
      <span><strong>{name(item)}</strong><small>Version {item.version ?? 1} · {new Date(item.createdAt).toLocaleDateString()}</small></span>
      <DocumentStatus doc={item}/>
      <ChevronRight size={16} aria-hidden />
    </button>;
  }
  return <section className="ndx-surface" id={embedded ? 'documents' : 'package-documents'}>
    <div className="ndx-section-heading">
      <h2>Documents</h2>
      <div className="ndx-actions">
        {files.length > 0 && <Button variant="outline" size="sm" disabled={zip.isPending} onClick={() => zip.mutate()}>
          <Download size={15}/>Download all
        </Button>}
        {owner && <Button size="sm" variant={files.length ? 'outline' : 'default'} onClick={() => show(undefined, true)}>
          <Plus size={15}/>Generate document
        </Button>}
      </div>
    </div>
    {query.isError ? <p className="ndx-pad" role="alert">Could not load documents. <button className="ndx-link" onClick={() => void query.refetch()}>Retry</button></p>
      : query.isPending ? <p className="ndx-pad" role="status">Loading documents…</p>
      : <>
        {current.map(row)}
        {!current.length && <EmptyState title="No current documents" icon={FileText}>
          <p>Generate a draft from the system profile and project details.</p>
        </EmptyState>}
        {older.length > 0 && <details className="ndx-doc-history">
          <summary>Previous versions ({older.length})</summary>
          {older.map(row)}
        </details>}
        {selected && !doc && <p role="alert" className="ndx-notice">This document is unavailable. <button className="ndx-link" onClick={() => show()}>Dismiss</button></p>}
      </>}
    {owner && <div className="ndx-pad"><DocumentGenerationProgress runs={runs.runsQuery.data ?? []}
      isError={runs.runsQuery.isError} busy={runs.generationAction.isPending}
      onRefresh={() => void runs.runsQuery.refetch()} onAction={(id, action) => runs.generationAction.mutate({id, action})}/></div>}
    {zip.isError && <p role="alert" className="ndx-notice">Could not download the documents. Try again.</p>}
    <div className="ndx-list-footer">
      {owner && !embedded ? <WorkspaceLink to={`/projects/${project.id}/compliance-workspace?section=review_generate#documents`} className="ndx-link">Prepare technical documents</WorkspaceLink>
        : embedded && <WorkspaceLink to={`/projects/${project.id}/compliance-package`} className="ndx-link">Audit package</WorkspaceLink>}
      <button className="ndx-link" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh</button>
    </div>
    {generating && (!selected || doc) ? <GenerateDialog key={doc?.id ?? project.id} projectId={project.id} initialType={doc?.type} documentId={doc?.id} close={() => show()}/>
      : doc && <DocumentDialog key={doc.id} project={project} doc={doc} versions={files} close={() => show()} generate={() => show(doc.id, true)}/>}
  </section>;
}

function GenerateDialog({ projectId, initialType, documentId, close }: { projectId: string; initialType?: string; documentId?: string; close: () => void }) {
  const { token, activeCompanyId } = useAuth();
  const client = useQueryClient();
  const readiness = useQuery({
    queryKey: ['generationReadiness', projectId, activeCompanyId],
    queryFn: () => getGenerationReadiness(projectId),
  });
  const refresh = useRefreshCompliance(projectId);
  const generation = useProjectDocuments(
    projectId, token, true, import.meta.env.VITE_MONETIZATION_ENABLED !== 'false',
    activeCompanyId ?? undefined, readiness.data, () => {
      void refresh();
      void client.invalidateQueries({queryKey: ['billing', 'usage', activeCompanyId]});
    }, initialType,
  );
  const { generateMutation, selectedDocumentTypes, docLimit, docsRemaining, toggleDocumentType, handleGenerateClick, handleRegenerate } = generation;
  const selectedTypes = documentId && initialType ? [initialType] : selectedDocumentTypes;
  const blocked = readiness.data?.documents?.length ? readiness.data.documents.some(item => selectedTypes.includes(item.documentType) && item.status === 'insufficient') : readiness.data?.status === 'insufficient';
  const limited = docLimit !== Number.MAX_SAFE_INTEGER;
  const pending = generateMutation.isPending;
  const started = generateMutation.isSuccess;
  return <Dialog title={initialType ? 'Regenerate document' : 'Generate documents'} onClose={close} busy={pending}>
    {started ? <>
      <p role="status">Generation started. Progress is saved and can be resumed from the document list.</p>
      <div className="ndx-actions"><Button onClick={close}>Back to documents</Button></div>
    </> : <>
      {readiness.isPending ? <p role="status">Checking project details…</p> : readiness.isError ? <p role="alert" className="ndx-notice">
        Could not check generation readiness. <button className="ndx-link" onClick={() => void readiness.refetch()}>Retry</button>
      </p> : readiness.data && <div className={'ndx-notice' + (blocked ? ' ndx-warning' : '')}>
        <div>
          <strong>{readiness.data.summary}</strong>
          {readiness.data.missingCriticalFields.length > 0 && <p>{readiness.data.missingCriticalFields.join(' · ')}</p>}
          {readiness.data.weakSections.length > 0 && <p>{readiness.data.weakSections.join(' · ')}</p>}
          {readiness.data.status !== 'ready' && <WorkspaceLink className="ndx-link" to={`/projects/${projectId}/compliance-workspace?section=system_overview`}>Edit project details</WorkspaceLink>}
        </div>
      </div>}
      {readiness.data?.documents?.length ? <DocumentReadinessPanel documents={readiness.data.documents.filter(item => selectedTypes.includes(item.documentType))}/> : null}
      {!documentId && <fieldset disabled={pending} className="ndx-choice-list">
        <legend className="ndx-question-label">Choose documents</legend>
        {DOCUMENT_GENERATION_OPTIONS.map(option => <label key={option.type} className="ndx-choice">
          <input type="checkbox" checked={selectedDocumentTypes.includes(option.type)} onChange={() => toggleDocumentType(option.type)}/>
          <span><strong>{option.label}</strong><small>{option.description}</small></span>
        </label>)}
      </fieldset>}
      {limited && <small>{docsRemaining} of {docLimit} documents remaining this month</small>}
      {generateMutation.isError && <p role="alert" className="ndx-notice">Could not start generation. Check your project details and retry.</p>}
      <div className="ndx-actions">
        <Button type="button" variant="outline" onClick={close} disabled={pending}>Cancel</Button>
        <Button disabled={pending || !readiness.data || blocked || !selectedTypes.length}
          onClick={() => documentId && initialType ? handleRegenerate(documentId, initialType) : handleGenerateClick()}>
            {pending ? 'Starting…' : documentId ? 'Generate new version' : selectedTypes.length > 1 ? 'Generate documents' : 'Generate document'}
        </Button>
      </div>
    </>}
  </Dialog>;
}
