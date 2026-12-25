import type {
  AssessmentChanges,
  RequirementChange,
} from '@complianx/contracts/ai-systems';
import type { Prisma } from '@prisma/client';
import { materialAssessmentAuditFilter } from '../../../ai-systems/application/projects/workflow-freshness';
import {
  EU_AI_ACT_REQUIREMENT_CATALOGUE,
  getEuAiActRequirement,
} from '../../../regulatory-frameworks/application/requirements/eu-ai-act-requirement-catalogue';
import { compareRequirement } from '../../../regulatory-frameworks/application/requirements/requirement-basis';

export const latestClassificationOrder: Prisma.ClassificationResultOrderByWithRelationInput[] =
  [{ createdAt: 'desc' }, { id: 'desc' }];

export function proposedRequirements(result: Record<string, unknown>) {
  const proposed = new Map<
    string,
    {
      role: string;
      catalogue: ReturnType<typeof getEuAiActRequirement>;
      reason: string;
    }
  >();
  if (!Array.isArray(result.obligations)) return proposed;
  for (const value of result.obligations as unknown[]) {
    if (!value || typeof value !== 'object') continue;
    const item = value as Record<string, unknown>;
    const role = typeof item.role === 'string' ? item.role : 'general';
    const catalogue = getEuAiActRequirement(role);
    const reason =
      typeof item.title === 'string'
        ? item.title
        : 'Suggested by the current assessment.';
    proposed.set(catalogue.id, { role, catalogue, reason });
  }
  return proposed;
}

export function requirementRole(catalogueId: string) {
  return Object.entries(EU_AI_ACT_REQUIREMENT_CATALOGUE).find(
    ([, entry]) => entry.id === catalogueId,
  )?.[0];
}

/** Compare against immutable classification inputs, even when a draft was edited in place. */
export async function assessmentChanges(
  tx: Prisma.TransactionClient,
  projectId: string,
  companyId: string,
  assessment: {
    packVersionId: string;
    answers: Prisma.JsonValue;
    packVersion: { questionPack: Prisma.JsonValue };
  },
  proposed: ReturnType<typeof proposedRequirements>,
): Promise<AssessmentChanges | undefined> {
  const previous = await tx.classificationResult.findFirst({
    where: { assessment: { projectId } },
    orderBy: latestClassificationOrder,
    select: {
      id: true,
      createdAt: true,
      reviewStatus: true,
      inputFacts: true,
      assessment: {
        select: {
          packVersionId: true,
          packVersion: { select: { questionPack: true } },
        },
      },
    },
  });
  if (!previous) return undefined;
  const [priorRows, materialChange] = await Promise.all([
    tx.aiSystemObligation.findMany({
      where: { projectId, classificationResultId: previous.id },
      select: {
        applicabilityReason: true,
        approvalState: true,
        obligation: { select: { catalogue: true } },
      },
    }),
    tx.auditEvent.findFirst({
      where: {
        projectId,
        companyId,
        createdAt: { gt: previous.createdAt },
        OR: materialAssessmentAuditFilter,
      },
      orderBy: { createdAt: 'desc' },
      select: { entityType: true },
    }),
  ]);
  let contextChange: string | undefined;
  if (previous.assessment.packVersionId !== assessment.packVersionId) {
    contextChange =
      'The regulatory content version changed. Check this requirement against the new version.';
  } else if (previous.reviewStatus === 'OVERRIDDEN') {
    contextChange =
      'A reviewer overrode the previous classification. Check that decision against the new result.';
  } else if (materialChange) {
    const source =
      materialChange.entityType === 'SystemAsset'
        ? 'system assets'
        : materialChange.entityType === 'SystemLifecycleEvent'
          ? 'lifecycle stage'
          : 'system profile';
    contextChange = 'The ' + source + ' changed since the previous assessment.';
  }
  const prior = new Map(
    priorRows.map((row) => [row.obligation.catalogue.id, row]),
  );
  const ids = new Set([...proposed.keys(), ...prior.keys()]);
  const requirements: RequirementChange[] = [];
  for (const catalogueId of ids) {
    const before = prior.get(catalogueId);
    const after = proposed.get(catalogueId);
    const catalogue = after?.catalogue;
    const role = after?.role ?? requirementRole(catalogueId) ?? 'general';
    const comparison = compareRequirement(
      role,
      {
        answers: previous.inputFacts,
        questionPack: previous.assessment.packVersion.questionPack,
        reason: before
          ? (before.applicabilityReason ?? before.obligation.catalogue.text)
          : undefined,
      },
      {
        answers: assessment.answers,
        questionPack: assessment.packVersion.questionPack,
        reason: after?.reason,
      },
      contextChange,
    );
    requirements.push({
      ...comparison,
      catalogueId,
      title: catalogue?.text ?? before!.obligation.catalogue.text,
      article: catalogue?.article ?? before!.obligation.catalogue.aiActArticle,
      previouslyApproved: before?.approvalState === 'APPROVED',
    });
  }
  return {
    previousClassificationId: previous.id,
    previousDate: previous.createdAt.toISOString(),
    requirements,
  };
}
