import { Navigate, useParams } from 'react-router-dom';
import { WorkspaceLink } from '@/app/layout/WorkspaceLink';
import { ChevronRight } from 'lucide-react';
import { AppShell } from '@/app/layout/AppShell';
import { useAuth } from '@/app/providers/AuthContext';

const tools = [
  { label: 'Trust assessment', description: 'Track fairness, robustness and drift with datasets and models.', path: 'trust' },
  {
    label: 'Compliance traceability',
    description:
      'Connect system assets, permanent requirements, technical measures, documentation, evidence, and assessment coverage.',
    path: 'traceability',
  },
  {
    label: 'Compliance scoring',
    description:
      'Score requirements and keep versioned rationale and evidence links.',
    path: 'assessment',
  },
  {
    label: 'Project details',
    description:
      'Edit the complete documentation workspace and generated-document inputs.',
    path: 'compliance-workspace',
  },
  {
    label: 'Findings and actions',
    description: 'Track problems, owners, remediation, and review decisions.',
    path: 'findings',
  },
  {
    label: 'Messages',
    description:
      'Keep project questions, decisions, and review notes together.',
    path: 'messages',
  },
] as const;

export default function ProjectAdvancedPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { token, initializing } = useAuth();

  if (!initializing && !token) return <Navigate to="/login" replace />;

  return (
    <AppShell projectId={projectId}>
      <section className="ndx-narrow ndx-surface">
        <div className="ndx-section-heading"><h2>Advanced tools</h2></div>
        {tools.map(tool => (
          <WorkspaceLink key={tool.path} to={`/projects/${projectId}/${tool.path}`}
            className="ndx-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) 16px' }}>
            <span><strong>{tool.label}</strong><small>{tool.description}</small></span>
            <ChevronRight size={16}/>
          </WorkspaceLink>
        ))}
      </section>
    </AppShell>
  );
}
