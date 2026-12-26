import type {
  ProjectDetail,
  SectionArtifactItem,
  UserRef,
} from '@complianx/contracts/ai-systems';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useAuth } from '@/app/providers/AuthContext';
import type {
  ObligationEvidenceLink,
  ProjectFinding,
  ProjectObligation,
} from '../api';
import { evidenceState, supportingEvidence } from './requirement-workflow';

export type ComplianceData = {
  project: ProjectDetail;
  requirements: ProjectObligation[];
  findings: ProjectFinding[];
  canReview: boolean;
  canEdit: boolean;
  refresh: () => Promise<void>;
};

export type WorkRow = {
  id: string;
  title: string;
  subtitle?: string | null;
  owner?: UserRef | null;
  priority?: string;
  category?: string;
  article?: string | null;
  review?: string;
  count?: number;
  status: string;
  tone: 'success' | 'warning' | 'pending' | 'danger' | 'neutral';
};

export function useRefreshCompliance(projectId: string) {
  const client = useQueryClient();
  const { activeCompanyId } = useAuth();
  return useCallback(async () => {
    await Promise.all([
      ...[
        'project',
        'sections',
        'project-workflow-summary',
        'obligations',
        'findings',
        'assessmentWorkspace',
        'traceability-model',
        'compliance-packages',
        'package-readiness',
        'documents',
        'generationReadiness',
      ].map((name) =>
        client.invalidateQueries({
          queryKey: [name, projectId, activeCompanyId],
        }),
      ),
      client.invalidateQueries({ queryKey: ['projects', activeCompanyId] }),
      client.invalidateQueries({ queryKey: ['obligationEvidence', projectId] }),
      client.invalidateQueries({
        queryKey: ['obligation-traceability', projectId],
      }),
    ]);
  }, [client, projectId, activeCompanyId]);
}

export function asEvidence(file: SectionArtifactItem) {
  return { ...file, reviewedById: file.reviewedBy?.id };
}

export function projectFiles(project: ProjectDetail) {
  return (project.sections ?? []).flatMap((section) =>
    (section.artifacts ?? []).map((file) => ({
      ...file,
      section: section.name,
    })),
  );
}

export function projectEvidence(
  project: ProjectDetail,
  items: ProjectObligation[],
) {
  const files = new Map(
    projectFiles(project).map((file) => [file.id, asEvidence(file)]),
  );
  const documents = new Map(
    (project.documents ?? []).map((doc) => [doc.id, doc]),
  );
  return new Map(
    items.map((item) => {
      const links: ObligationEvidenceLink[] = (item.evidence ?? []).map(
        (link) => ({
          id: link.id,
          linkType: link.linkType,
          artifact: link.artifactId ? files.get(link.artifactId) : undefined,
          document: link.documentId
            ? documents.get(link.documentId)
            : undefined,
        }),
      );
      return [item.id, supportingEvidence(links)] as const;
    }),
  );
}

export function fileStatus(file: SectionArtifactItem, now: number) {
  return evidenceState(
    { id: file.id, linkType: 'SUPPORTING', artifact: asEvidence(file) },
    now,
  );
}

export function closedFinding(finding: ProjectFinding) {
  return ['RESOLVED', 'ACCEPTED_RISK'].includes(finding.status);
}
