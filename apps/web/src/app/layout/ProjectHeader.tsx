import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, Check, ChevronDown, Ellipsis, FileText, LayoutGrid, ListChecks,
  MessageSquareText, Network, ShieldCheck, SlidersHorizontal, Search,
} from 'lucide-react';
import { useAuth } from '@/app/providers/AuthContext';
import { getProjectWorkflowSummary, listProjects } from '@/domains/ai-systems/api';
import { PROJECT_WORKFLOW_STAGES, projectWorkflowStagePath } from '@/domains/ai-systems/lib/workflow-stages';
import { Menu } from '@/shared/components/ui/menu';
import { Dialog } from '@/shared/components/ui/dialog';
import { SearchBox } from '@/shared/components/ui/workspace';
import { WorkspaceLink } from './WorkspaceLink';
import { useWorkspaceOrigin } from './useWorkspaceOrigin';

const tools = [
  { path: 'traceability', label: 'Traceability', icon: Network },
  { path: 'compliance-workspace', label: 'Project details', icon: FileText },
  { path: 'assessment', label: 'Compliance scoring', icon: ListChecks },
  { path: 'trust', label: 'Trust assessment', icon: ShieldCheck },
  { path: 'advanced', label: 'Advanced tools', icon: SlidersHorizontal },
];

function SystemPicker({ projectId, close }: { projectId: string; close: () => void }) {
  const { activeCompanyId } = useAuth();
  const [search, setSearch] = useState('');
  const projects = useQuery({
    queryKey: ['projects', activeCompanyId],
    enabled: Boolean(activeCompanyId),
    queryFn: listProjects,
  });
  const matches = (projects.data ?? []).filter(project => project.name.toLowerCase().includes(search.trim().toLowerCase()));
  return <Dialog title="Switch AI system" onClose={close}>
    <SearchBox label="Search systems" value={search} onChange={setSearch} />
    {projects.isPending && <p role="status">Loading systems…</p>}
    {projects.isError && <p role="alert">Could not load systems. <button className="ndx-link" onClick={() => void projects.refetch()}>Retry</button></p>}
    {projects.isSuccess && !matches.length && <p>No systems match this search.</p>}
    <div className="ndx-picker-list">
      {matches.map(project => <WorkspaceLink key={project.id} to={`/projects/${project.id}/overview`} onClick={close}>
        {project.id === projectId ? <Check size={16}/> : <Search size={16} aria-hidden/>}
        <span>{project.name}</span>
      </WorkspaceLink>)}
    </div>
  </Dialog>;
}

export function ProjectHeader({ projectId }: { projectId: string }) {
  const { activeCompanyId } = useAuth();
  const { pathname } = useLocation();
  const origin = useWorkspaceOrigin();
  const [picking, setPicking] = useState(false);
  const base = `/projects/${projectId}`;
  const path = pathname.split('/')[3] || 'overview';
  const current = ['evidence', 'findings'].includes(path) ? 'requirements'
    : path === 'organization-profile' ? 'ai-system-profile'
    : path === 'documents' ? 'compliance-package' : path;
  const summary = useQuery({
    queryKey: ['project-workflow-summary', projectId, activeCompanyId],
    enabled: Boolean(projectId && activeCompanyId),
    queryFn: () => getProjectWorkflowSummary(projectId),
    staleTime: 15_000,
  });
  if (!activeCompanyId || (current === 'overview' && summary.isError)) return null;
  const name = summary.data?.name ?? (summary.isError ? 'AI system' : 'Loading system…');
  return (
    <header className="ndx-project-header">
      <div className="ndx-frame">
        <div className="ndx-breadcrumb">
          <Link to={origin?.href ?? '/dashboard'} state={{ restore: origin?.y }}>
            <ArrowLeft size={15}/>{origin?.label ?? 'AI systems'}
          </Link>
          {origin && origin.label !== 'AI systems' && <Link to="/dashboard">Dashboard</Link>}
        </div>
        <div className="ndx-system-heading">
          <h1>
            <button type="button" className="ndx-system-trigger" aria-label={`Switch AI system · ${name}`}
              onClick={() => setPicking(true)}>
              <span>{name}</span><ChevronDown size={18}/>
            </button>
          </h1>
          <div className="ndx-project-tools">
            <WorkspaceLink to={base + '/messages'} className="ndx-tool" aria-label="Messages"
              aria-current={path === 'messages' ? 'page' : undefined}>
              <MessageSquareText size={17}/><span>Messages</span>
            </WorkspaceLink>
            <Menu label="Project tools" trigger={<><Ellipsis size={18}/><span>More</span></>}>
              {tools.map(({ path, label, icon: Icon }) => (
                <WorkspaceLink key={path} to={base + '/' + path}><Icon size={16}/>{label}</WorkspaceLink>
              ))}
            </Menu>
          </div>
        </div>
        <nav className="ndx-stages" aria-label="Project stages">
          <WorkspaceLink to={base + '/overview'} aria-current={current === 'overview' ? 'page' : undefined}>
            <LayoutGrid size={16}/>Overview
          </WorkspaceLink>
          {PROJECT_WORKFLOW_STAGES.map(stage => {
            const complete = summary.data?.completedStages.includes(stage.id);
            return <WorkspaceLink key={stage.id} to={projectWorkflowStagePath(projectId, stage)}
              aria-current={current === stage.path ? 'page' : undefined}
              aria-label={`${stage.number}. ${stage.label}`}
              title={stage.description}>
              <span className={complete ? 'ndx-stage-number is-complete' : 'ndx-stage-number'} aria-hidden>
                {complete ? <Check size={13} strokeWidth={2.6}/> : stage.number}
              </span>
              {stage.label}{complete && <span className="sr-only"> complete</span>}
            </WorkspaceLink>;
          })}
        </nav>
      </div>
      {picking && <SystemPicker projectId={projectId} close={() => setPicking(false)}/>}
    </header>
  );
}
