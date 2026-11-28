import type { DocumentRegulatoryContext } from '../../../../platform/ai/document-output';
import type { ExtractedArtifact } from '../../../evidence/application/extraction/evidence-extraction.service';
import {
  evidencePassageIndex,
  focusReportSection,
} from './section-evidence-retrieval';

it('focuses model input on the section and includes real obligation references', () => {
  const regulatory: DocumentRegulatoryContext = {
    assessmentId: 'assessment',
    classificationId: 'classification',
    assessmentVersion: 1,
    category: 'HIGH_RISK',
    reviewStatus: 'REVIEWED',
    regulatoryContentVersion: 'pack-v1',
    ruleSetVersion: 'rules-v1',
    operatorRoles: ['provider'],
    rationale: [],
    legalReferences: ['Article 14'],
    missingInformation: [],
    reviewIssues: [],
    obligations: [
      {
        id: 'review',
        title: 'Human oversight',
        legalReference: 'Article 14',
        applicabilityReason: null,
        status: 'COMPLETE',
        approvalState: 'APPROVED',
      },
      {
        id: 'dataplan',
        title: 'Data quality',
        legalReference: 'Article 10',
        applicabilityReason: null,
        status: 'IN_PROGRESS',
        approvalState: 'DRAFT',
      },
    ],
  };
  const notes: ExtractedArtifact = {
    artifactId: 'approved-note',
    sectionName: 'human_oversight',
    version: 2,
    checksum: 'fixture-checksum',
    citationKey: 'OVERSIGHT',
    originalName: 'operator-log.txt',
    reviewStatus: 'APPROVED',
    extractedAt: '2026-11-28T00:00:00.000Z',
    status: 'EXTRACTED',
    passages: [
      {
        id: 'p1',
        location: 'Line 2',
        text: 'The supervisor confirmed intervention.',
      },
    ],
  };
  const unrelated: ExtractedArtifact = {
    ...notes,
    artifactId: 'training-file',
    sectionName: 'model_info',
    citationKey: 'TRAINING',
    originalName: 'training.csv',
    passages: [{ id: 'p1', location: 'Line 25', text: 'Calibration values.' }],
  };
  const sources = evidencePassageIndex(
    [notes, unrelated],
    [{ id: 'review', evidence: [{ artifactId: 'approved-note' }] }],
  );
  const focused = focusReportSection(
    'Human oversight',
    { name: 'Fixture' },
    {
      model_info: { details: 'Independent model notes' },
      human_oversight: { roles: 'Reviewer' },
    },
    regulatory,
    [notes, unrelated],
    sources,
  );
  expect(focused.input.sections).toEqual({
    human_oversight: { roles: 'Reviewer' },
  });
  expect(focused.evidence).toEqual([
    expect.objectContaining({
      artifactId: 'approved-note',
      passageId: 'p1',
      version: 2,
      requirementIds: ['review'],
    }),
  ]);
  expect(focused.regulatory.obligations.map(({ id }) => id)).toEqual([
    'review',
  ]);
});
