import type {
  DocumentReadiness,
  DocumentTemplateChecklist,
  GenerationReadiness,
} from '@complianx/contracts/ai-systems';
import type { DocumentRegulatoryContext } from '../../../../platform/ai/document-output';
import type { GeneratedDocumentType } from '../report-generation/document-types';
import { getDocumentDefinition } from '../report-generation/document-templates';

export type DocumentReadinessInput = {
  profile: Record<string, unknown>;
  sections: Record<string, unknown>;
  regulatory: DocumentRegulatoryContext;
  evidenceCategories: Set<string>;
  approvedEvidenceSections: Set<string>;
};

export function checkDocumentReadiness(
  type: GeneratedDocumentType,
  {
    profile,
    sections,
    regulatory,
    evidenceCategories,
    approvedEvidenceSections,
  }: DocumentReadinessInput,
): DocumentReadiness {
  const template = getDocumentDefinition(type);
  const isAnnex = type === 'technical_doc';
  const applicability = isAnnex ? annexApplicability(regulatory) : 'GENERAL';
  const facts = { ...sections, profile };
  const sectionChecks: DocumentTemplateChecklist[] = template.sections.map(
    (section) => {
      const checks = section.requirements.map(
        (requirement): DocumentTemplateChecklist['checks'][number] => {
          const condition =
            requirement.id === '7:alternatives' &&
            fieldValue(facts, 'annex_iv.appliesHarmonisedStandards') === false
              ? true
              : requirement.applicableWhen
                ? fieldValue(facts, requirement.applicableWhen)
                : true;
          const present = requirement.sources.some((key) =>
            provided(fieldValue(facts, key)),
          );
          return {
            id: requirement.id,
            label: requirement.label,
            reference: requirement.reference,
            status:
              applicability === 'OUTSIDE_RECORDED_SCOPE' || condition === false
                ? 'OUTSIDE_RECORDED_SCOPE'
                : condition !== true
                  ? 'VERIFY_APPLICABILITY'
                  : present
                    ? 'CAPTURED'
                    : 'MISSING',
          };
        },
      );
      const docs = section.evidenceCategories.some((category) =>
        evidenceCategories.has(category),
      );
      const linked = section.requirements.some(({ sources }) =>
        sources.some((key) => approvedEvidenceSections.has(key.split('.')[0])),
      );
      return {
        id: section.id,
        title: section.title,
        evidenceCategories: section.evidenceCategories,
        evidenceStatus: linked
          ? 'APPROVED_LINKS'
          : docs
            ? 'DOCUMENTED'
            : 'MISSING',
        checks,
      };
    },
  );
  const applicable = sectionChecks
    .flatMap(({ checks }) => checks)
    .filter(({ status }) => status !== 'OUTSIDE_RECORDED_SCOPE');
  const captured = applicable.filter(({ status }) => status === 'CAPTURED');
  const missingInformation = [
    ...applicable
      .filter(
        ({ status }) =>
          status === 'MISSING' || status === 'VERIFY_APPLICABILITY',
      )
      .map(({ status, label }) =>
        status === 'VERIFY_APPLICABILITY'
          ? `Check whether this applies — ${label}`
          : label,
      ),
    ...(applicability === 'REQUIRES_REVIEW'
      ? [
          'Confirm provider role and classification before relying on Annex IV coverage.',
        ]
      : []),
  ];
  const hasBasicFacts =
    type === 'risk_assessment'
      ? provided(fieldValue(facts, 'risk_assessment.risks'))
      : [
          fieldValue(facts, 'profile.intendedUse'),
          fieldValue(facts, 'system_overview.purpose'),
          fieldValue(facts, 'model_info.modelType'),
        ].some(provided);
  if (!hasBasicFacts)
    missingInformation.unshift(
      type === 'risk_assessment'
        ? 'Record at least one system risk.'
        : 'Describe the intended use or system model.',
    );
  const status = !hasBasicFacts
    ? 'insufficient'
    : missingInformation.length ||
        sectionChecks.some(
          ({ evidenceStatus, checks }) =>
            evidenceStatus !== 'APPROVED_LINKS' &&
            checks.some(({ status }) => status !== 'OUTSIDE_RECORDED_SCOPE'),
        )
      ? 'partial'
      : 'ready';
  return {
    documentType: type,
    templateId: template.id,
    templateVersion: template.version,
    frameworkKey: template.frameworkKey,
    regulatoryContentVersion:
      template.contentVersion === 'assessment-pack'
        ? regulatory.regulatoryContentVersion
        : template.contentVersion,
    applicability,
    classificationReview: regulatory.reviewStatus,
    status,
    capturedChecks: captured.length,
    applicableChecks: applicable.length,
    sections: sectionChecks,
    missingInformation,
  };
}

export function combineDocumentReadiness(
  documents: DocumentReadiness[],
): GenerationReadiness {
  const status = documents.some((entry) => entry.status === 'insufficient')
    ? 'insufficient'
    : documents.some((entry) => entry.status === 'partial')
      ? 'partial'
      : 'ready';
  const counts = documents.reduce(
    (total, item) => ({
      captured: total.captured + item.capturedChecks,
      applicable: total.applicable + item.applicableChecks,
    }),
    { captured: 0, applicable: 0 },
  );
  return {
    documents,
    score: counts.applicable
      ? Math.round((counts.captured / counts.applicable) * 100)
      : 0,
    status,
    generationMode:
      status === 'ready' ? 'full' : status === 'partial' ? 'draft' : 'gap_only',
    missingCriticalFields: [
      ...new Set(documents.flatMap((entry) => entry.missingInformation)),
    ],
    weakSections: [
      ...new Set(
        documents.flatMap(({ sections }) =>
          sections.flatMap(({ title, checks, evidenceStatus }) =>
            evidenceStatus !== 'APPROVED_LINKS' &&
            checks.some(({ status }) => status !== 'OUTSIDE_RECORDED_SCOPE')
              ? [title]
              : [],
          ),
        ),
      ),
    ],
    summary:
      status === 'insufficient'
        ? 'Add the basic information required by the selected document.'
        : status === 'partial'
          ? 'A draft can be generated with recorded gaps for review.'
          : 'The applicable documentation checks have supporting information.',
  };
}

function annexApplicability(
  regulatory: DocumentRegulatoryContext,
): DocumentReadiness['applicability'] {
  if (
    !regulatory.classificationId ||
    !regulatory.reviewStatus ||
    regulatory.reviewStatus === 'PENDING' ||
    regulatory.reviewIssues.length
  ) {
    return 'REQUIRES_REVIEW';
  }
  if (
    regulatory.highRisk === false ||
    regulatory.inScope === false ||
    (regulatory.operatorRoles.length &&
      !regulatory.operatorRoles.includes('provider'))
  ) {
    return 'OUTSIDE_RECORDED_SCOPE';
  }
  return regulatory.highRisk === true &&
    regulatory.operatorRoles.includes('provider')
    ? 'RECORDED_SCOPE'
    : 'REQUIRES_REVIEW';
}

function fieldValue(facts: Record<string, unknown>, path: string) {
  const index = path.indexOf('.');
  const section = facts[path.slice(0, index)];
  return section && typeof section === 'object' && !Array.isArray(section)
    ? (section as Record<string, unknown>)[path.slice(index + 1)]
    : undefined;
}

function provided(value: unknown) {
  return typeof value === 'string'
    ? Boolean(value.trim())
    : Array.isArray(value)
      ? value.some(
          (entry) => typeof entry === 'string' && Boolean(entry.trim()),
        )
      : typeof value === 'number' && Number.isFinite(value);
}
