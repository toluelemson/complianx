import { useQuery } from '@tanstack/react-query';
import type { ProjectDetail, UserRef } from '@complianx/contracts/ai-systems';
import { useAuth } from '@/app/providers/AuthContext';
import { listProjectReviewers } from '../api';

export function useProjectAssignees(project: ProjectDetail) {
  const { activeCompanyId, token } = useAuth();
  const candidates = useQuery({
    queryKey: ['projectReviewers', project.id, activeCompanyId],
    enabled: Boolean(token && activeCompanyId && project.viewerRole === 'OWNER'),
    queryFn: () => listProjectReviewers(project.id),
  });
  const members = new Map<string, UserRef>();
  for (const member of [project.owner, project.reviewer, project.approver, ...(candidates.data ?? [])]) {
    if (member) members.set(member.id, member);
  }
  return [...members.values()];
}
