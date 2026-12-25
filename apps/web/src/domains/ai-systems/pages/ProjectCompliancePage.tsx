import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { AppShell } from '@/app/layout/AppShell';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { useAuth } from '@/app/providers/AuthContext';
import { Button } from '@/shared/components/ui/button';
import { getProject, listProjectFindings, listProjectObligations } from '../api';
import { closedFinding, projectEvidence, projectFiles, useRefreshCompliance } from '../lib/compliance';
import { NewFinding, ProjectFindingsPage } from './ProjectFindingsPage';
import { ProjectEvidencePage, UploadEvidence } from './ProjectEvidencePage';
import { ProjectRequirementsPage } from './ProjectRequirementsPage';
import '@/styles/compliance.css';

export default function ProjectCompliancePage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { token, initializing, activeCompanyId, user } = useAuth();
  const { pathname, hash, state } = useLocation();
  const navigate = useNavigate();
  const [findingFor, setFindingFor] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const base = `/projects/${projectId}`;
  const view = pathname.split('/').pop();
  const refresh = useRefreshCompliance(projectId);
  const enabled = Boolean(token && activeCompanyId && projectId);
  const project = useQuery({
    queryKey: ['project', projectId, activeCompanyId],
    enabled,
    queryFn: () => getProject(projectId),
  });
  const requirements = useQuery({
    queryKey: ['obligations', projectId, activeCompanyId],
    enabled,
    queryFn: () => listProjectObligations(projectId),
  });
  const findings = useQuery({
    queryKey: ['findings', projectId, activeCompanyId],
    enabled,
    queryFn: () => listProjectFindings(projectId),
  });

  if (!initializing && !token) return <Navigate to="/login" replace />;
  if (hash.startsWith('#requirement-') && view !== 'requirements')
    return <Navigate to={base + '/requirements' + hash} state={state} replace />;

  if (project.isError || requirements.isError || findings.isError || !activeCompanyId)
    return <AppShell projectId={projectId}>
      <div role="alert" className="ndx-notice">Could not load this workspace.
        <button className="ndx-link" onClick={() => void refresh()}>Retry</button>
      </div>
    </AppShell>;
  if (!project.data || !requirements.data || !findings.data)
    return <AppShell projectId={projectId}><p role="status">Loading compliance work…</p></AppShell>;

  const admin = user?.companies?.some(membership => membership.companyId === activeCompanyId && membership.role === 'ADMIN');
  const owner = project.data.viewerRole === 'OWNER';
  const canReview = Boolean(admin || ['REVIEWER', 'APPROVER'].includes(project.data.viewerRole ?? ''));
  const data = {
    project: project.data, requirements: requirements.data, findings: findings.data,
    canEdit: canReview || owner, canReview, refresh,
  };
  const evidence = projectEvidence(data.project, data.requirements);
  const applicable = data.requirements.filter(item => item.status !== 'NOT_APPLICABLE');
  const approved = applicable.filter(item => item.approvalState === 'APPROVED' && evidence.get(item.id)?.approvedCount).length;
  const tabs = [
    { id: 'requirements', name: 'Requirements', count: data.requirements.length },
    { id: 'evidence', name: 'Evidence', count: projectFiles(data.project).length },
    { id: 'findings', name: 'Findings', count: data.findings.filter(item => !closedFinding(item)).length },
  ];

  return <AppShell projectId={projectId}>
    <div className="ndx-stack">
      <div className="ndx-between ndx-work-heading">
        <nav className="ndx-tabs" aria-label="Compliance views">
          {tabs.map(tab => <WorkspaceLink key={tab.id} to={base + '/' + tab.id} aria-current={tab.id === view ? 'page' : undefined}>
            {tab.name}<span className="ndx-count" aria-label={tab.count + (tab.id === 'findings' ? ' open' : '')}>{tab.count}</span>
          </WorkspaceLink>)}
        </nav>
        {view === 'requirements' && applicable.length > 0 && <div className="ndx-progress">
          <span><strong>{approved} of {applicable.length}</strong> approved</span>
          <progress aria-label="Approved requirements" max={applicable.length} value={approved}/>
        </div>}
        {view === 'evidence' && owner && <Button size="sm" onClick={() => setUploading(true)}><Plus size={16}/>Upload evidence</Button>}
        {view === 'findings' && data.canEdit && <Button size="sm" onClick={() => setFindingFor('')}><Plus size={16}/>Add finding</Button>}
      </div>
      {view === 'evidence' ? <ProjectEvidencePage {...data}/> :
        view === 'findings' ? <ProjectFindingsPage {...data}/> :
        <ProjectRequirementsPage {...data} evidence={evidence} addFinding={setFindingFor}/>}
    </div>
    {uploading && <UploadEvidence project={data.project} refresh={refresh} close={() => setUploading(false)}
      open={id => navigate(base + '/evidence#evidence-' + id, { state })}/>}
    {findingFor !== undefined && <NewFinding {...data} requirementId={findingFor} close={() => setFindingFor(undefined)}
      open={id => navigate(base + '/findings?item=' + id, { state })}/>}
  </AppShell>;
}
