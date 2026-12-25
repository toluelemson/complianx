import type { DocumentDraftSection } from '@complianx/contracts/ai-systems';
import {
  GeneratedDocumentSection,
  parseDocumentSection,
} from '../../../../platform/ai/document-output';
import type {
  DocumentSectionContext,
  DraftSectionDescriptor,
} from '../../../../platform/ai/llm.service';

export type PersistedContext = {
  descriptor: DraftSectionDescriptor;
  focus: DocumentSectionContext;
};

export function validateSectionCheckpoint(
  section: DocumentDraftSection,
  context: PersistedContext,
  snapshotId: string,
  editor?: { userId: string; replacementText: string },
) {
  const { descriptor, focus } = context;
  if (
    section.id !== descriptor.id ||
    section.title !== descriptor.title ||
    !Array.isArray(section.claims) ||
    !Array.isArray(section.missingInformation) ||
    !Array.isArray(section.regulatoryReferences) ||
    section.missingInformation.some(
      (gap) => typeof gap?.description !== 'string' || !gap.description.trim(),
    )
  )
    throw new Error('Section checkpoint has an invalid shape');

  if (editor) {
    const [assertion] = section.claims;
    if (
      section.generationStatus !== 'EDITED' ||
      section.editedById !== editor.userId ||
      section.claims.length !== 1 ||
      assertion.text !== editor.replacementText ||
      assertion.claimType !== 'CUSTOMER_ASSERTION' ||
      assertion.supportStatus !== 'UNSUPPORTED' ||
      assertion.requirementIds.length ||
      assertion.evidenceReferences.length
    )
      throw new Error('Section edit has an invalid shape');
  } else {
    if (
      section.sourceSnapshotId !== snapshotId ||
      section.generationStatus !== (descriptor.skip ?? 'GENERATED') ||
      (descriptor.skip &&
        (section.claims.length || section.regulatoryReferences.length))
    )
      throw new Error('Section checkpoint does not match the frozen plan');
    // The provider schema is applied to provider-authored fields. Readiness
    // may add more gap entries than its model-response limit.
    parseDocumentSection(
      JSON.stringify({
        claims: section.claims.map(({ id: _id, ...claim }) => claim),
        regulatoryReferences: section.regulatoryReferences,
        missingInformation: [],
      }),
      section.title,
      GeneratedDocumentSection,
      focus.regulatory,
      focus.evidence,
    );
  }

  return {
    missingInformation: section.missingInformation.length,
    claimsForHumanReview: section.claims.filter(
      (claim) => claim.claimType !== 'RECOMMENDATION',
    ).length,
    empty:
      section.generationStatus === 'GENERATED' &&
      !section.claims.length &&
      !section.missingInformation.length,
  };
}
