import type { DocumentRequirementTrace } from '@complianx/contracts/ai-systems';
import { Prisma } from '@prisma/client';
import type { DocumentRegulatoryContext } from '../../../../platform/ai/document-output';
import {
  assessmentReassessmentReasons,
  materialAssessmentAuditFilter,
} from '../../../ai-systems/application/projects/workflow-freshness';

export const reportProjectSelect = {
  id: true,
  name: true,
  industry: true,
  description: true,
  businessPurpose: true,
  providerOrDeveloper: true,
  responsibleOwner: true,
  intendedUse: true,
  intendedUsers: true,
  affectedPersons: true,
  deploymentGeography: true,
  lifecycleStage: true,
  operatorRoles: true,
  company: { select: { name: true } },
  sections: {
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      content: true,
      updatedAt: true,
      artifacts: {
        orderBy: [{ version: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          projectId: true,
          originalName: true,
          description: true,
          createdAt: true,
          status: true,
          version: true,
          checksum: true,
          citationKey: true,
          reviewComment: true,
          reviewedAt: true,
          reviewedById: true,
          validFrom: true,
          expiresAt: true,
        },
      },
    },
  },
  assessments: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: {
      id: true,
      versionNumber: true,
      requirementRows: {
        select: { id: true, obligationId: true, state: true, score: true },
        orderBy: { id: 'asc' },
      },
      packVersion: {
        select: {
          version: true,
          ruleSetVersion: true,
          status: true,
          supersededById: true,
        },
      },
      classifications: {
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: {
          id: true,
          createdAt: true,
          category: true,
          reasoningTrace: true,
          legalReferences: true,
          missingInformation: true,
          ambiguityFlags: true,
          resultSnapshot: true,
          regulatoryContentVersion: true,
          ruleSetVersion: true,
          reviewStatus: true,
          humanOverride: true,
        },
      },
    },
  },
  obligations: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      classificationResultId: true,
      applicabilityReason: true,
      status: true,
      approvalState: true,
      obligation: {
        select: {
          title: true,
          legalReference: true,
          catalogueId: true,
          trustworthinessPrinciple: true,
        },
      },
      assetLinks: {
        select: {
          systemAsset: {
            select: { id: true, projectId: true, name: true, version: true },
          },
        },
        orderBy: { systemAssetId: 'asc' },
      },
      documentationItems: {
        select: { id: true, projectId: true, title: true, documentType: true },
        orderBy: { id: 'asc' },
      },
      _count: { select: { evidence: true } },
      evidence: {
        where: { linkType: { in: ['PRIMARY', 'SUPPORTING'] } },
        select: { artifactId: true },
      },
    },
  },
  documentationItems: {
    select: { id: true, documentType: true, title: true },
    orderBy: { id: 'asc' },
  },
  auditEvents: {
    where: { OR: materialAssessmentAuditFilter },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { createdAt: true },
  },
} satisfies Prisma.ProjectSelect;

export type ReportProject = Prisma.ProjectGetPayload<{
  select: typeof reportProjectSelect;
}>;

function asObject(value: Prisma.JsonValue | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : undefined;
}

function textEntries(value: Prisma.JsonValue | undefined): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is string =>
      typeof entry === 'string' && Boolean(entry.trim()),
  );
}

export function currentReportObligations(project: ReportProject) {
  const classificationId = project.assessments[0]?.classifications[0]?.id;
  return project.obligations.filter(
    ({ classificationResultId }) =>
      !classificationResultId || classificationResultId === classificationId,
  );
}

export function resolveDocumentRegulatoryContext(
  project: ReportProject,
): DocumentRegulatoryContext {
  const assessment = project.assessments[0];
  const classification = assessment?.classifications[0];
  const snapshot = asObject(classification?.resultSnapshot);
  const roles = textEntries(snapshot?.operator_roles);
  const reviewIssues = assessmentReassessmentReasons(
    assessment,
    project.auditEvents[0]?.createdAt,
  );
  const rationale = Array.isArray(classification?.reasoningTrace)
    ? classification.reasoningTrace.flatMap((record) => {
        const summary = asObject(record)?.summary;
        return typeof summary === 'string' && summary.trim() ? [summary] : [];
      })
    : [];
  const overrideReason = asObject(classification?.humanOverride)?.reason;
  if (typeof overrideReason === 'string' && overrideReason.trim()) {
    rationale.push(`Human override reason: ${overrideReason}`);
  }
  if (classification?.reviewStatus === 'PENDING') {
    reviewIssues.push('The recorded classification awaits human review.');
  }
  if (
    Array.isArray(classification?.ambiguityFlags) &&
    classification.ambiguityFlags.length
  ) {
    reviewIssues.push('The classification has unresolved ambiguity flags.');
  }
  const obligations = currentReportObligations(project).map((entry) => ({
    id: entry.id,
    title: entry.obligation.title,
    legalReference: entry.obligation.legalReference,
    applicabilityReason: entry.applicabilityReason,
    approvalState: entry.approvalState,
    status: entry.status,
  }));
  return {
    assessmentId: assessment?.id ?? null,
    classificationId: classification?.id ?? null,
    assessmentVersion: assessment?.versionNumber ?? null,
    category: classification?.category ?? null,
    inScope: typeof snapshot?.in_scope === 'boolean' ? snapshot.in_scope : null,
    highRisk: recordedHighRisk(
      classification?.category,
      classification?.reviewStatus,
      snapshot?.high_risk,
    ),
    reviewStatus: classification?.reviewStatus ?? null,
    regulatoryContentVersion:
      classification?.regulatoryContentVersion ??
      assessment?.packVersion.version ??
      null,
    ruleSetVersion:
      classification?.ruleSetVersion ??
      assessment?.packVersion.ruleSetVersion ??
      null,
    operatorRoles: roles.length ? roles : textEntries(project.operatorRoles),
    rationale,
    legalReferences: [
      ...new Set([
        ...textEntries(classification?.legalReferences),
        ...obligations.flatMap(({ legalReference }) =>
          legalReference ? [legalReference] : [],
        ),
      ]),
    ],
    missingInformation: classification
      ? textEntries(classification.missingInformation)
      : ['Complete the deterministic regulatory assessment.'],
    reviewIssues,
    obligations,
  };
}

export function resolveDocumentRequirements(
  project: ReportProject,
  availableArtifactIds: Set<string>,
): DocumentRequirementTrace[] {
  const assessment = project.assessments[0];
  const rows = new Map(
    assessment?.requirementRows.map((row) => [row.obligationId, row]),
  );
  return currentReportObligations(project).map((entry) => {
    const row = rows.get(entry.id);
    return {
      obligationId: entry.id,
      catalogueRequirementId: entry.obligation.catalogueId,
      title: entry.obligation.title,
      legalReference: entry.obligation.legalReference,
      trustworthinessPrinciple: entry.obligation.trustworthinessPrinciple,
      assets: entry.assetLinks
        .map(({ systemAsset }) => systemAsset)
        .filter(({ projectId }) => projectId === project.id)
        .map(({ id, name, version }) => ({ id, name, version })),
      documentation: entry.documentationItems
        .filter(({ projectId }) => projectId === project.id)
        .map(({ id, title, documentType }) => ({ id, title, documentType })),
      artifactIds: [
        ...new Set(
          entry.evidence.flatMap(({ artifactId }) =>
            artifactId && availableArtifactIds.has(artifactId)
              ? [artifactId]
              : [],
          ),
        ),
      ],
      assessment:
        assessment && row
          ? {
              id: assessment.id,
              rowId: row.id,
              state: row.state,
              score: row.score,
            }
          : null,
    };
  });
}

function recordedHighRisk(
  category: string | undefined,
  reviewStatus: string | undefined,
  legacy: Prisma.JsonValue | undefined,
) {
  const normalized = category
    ?.toLowerCase()
    .replaceAll('-', '_')
    .replaceAll(' ', '_');
  if (normalized === 'high_risk') return true;
  if (
    [
      'low_risk',
      'minimal_risk',
      'out_of_scope',
      'not_applicable',
      'prohibited',
    ].includes(normalized ?? '')
  )
    return false;
  return reviewStatus !== 'OVERRIDDEN' && typeof legacy === 'boolean'
    ? legacy
    : null;
}

export function reportProfile(project: ReportProject) {
  return {
    name: project.name,
    company: project.company?.name ?? null,
    providerOrDeveloper: project.providerOrDeveloper,
    responsibleOwner: project.responsibleOwner,
    industry: project.industry,
    description: project.description,
    businessPurpose: project.businessPurpose,
    intendedUse: project.intendedUse,
    intendedUsers: project.intendedUsers,
    affectedPersons: project.affectedPersons,
    deploymentGeography: project.deploymentGeography,
    lifecycleStage: project.lifecycleStage,
  };
}
