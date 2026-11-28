import type { DocumentRegulatoryContext } from '../../../../platform/ai/document-output';
import {
  checkDocumentReadiness,
  combineDocumentReadiness,
  type DocumentReadinessInput,
} from './document-readiness';

const reviewedHighRisk: DocumentRegulatoryContext = {
  assessmentId: 'test-assessment',
  classificationId: 'test-classification',
  assessmentVersion: 1,
  category: 'action_required',
  highRisk: true,
  inScope: true,
  reviewStatus: 'REVIEWED',
  regulatoryContentVersion: 'fixture-pack',
  ruleSetVersion: 'fixture-rules',
  operatorRoles: ['provider'],
  rationale: [],
  legalReferences: [],
  missingInformation: [],
  reviewIssues: [],
  obligations: [],
};
const inputs: DocumentReadinessInput = {
  profile: {
    intendedUse: 'Synthetic recruitment support',
    providerOrDeveloper: 'Fixture developer',
  },
  sections: {
    system_overview: {
      purpose: 'Draft recruitment workspace',
      intendedUsers: 'Test users',
    },
    annex_iv: {
      '2(g):methods': 'The test procedures are written down.',
      isProductComponent: false,
      appliesHarmonisedStandards: false,
    },
  },
  regulatory: reviewedHighRisk,
  evidenceCategories: new Set(['MONITORING_AND_TESTING']),
  approvedEvidenceSections: new Set(),
};

it('assesses all nine Annex IV categories and individual subclauses', () => {
  const plan = checkDocumentReadiness('technical_doc', inputs);
  expect(plan).toMatchObject({
    templateId: 'eu-ai-act-article-11-annex-iv',
    regulatoryContentVersion: 'fixture-pack',
    applicability: 'RECORDED_SCOPE',
    status: 'partial',
  });
  expect(plan.sections).toHaveLength(9);
  const checks = plan.sections.flatMap(({ checks }) => checks);
  expect(checks.length).toBeGreaterThan(25);
  expect(checks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: '2(g):methods',
        reference: 'Annex IV 2(g)',
        status: 'CAPTURED',
      }),
      expect.objectContaining({ id: '2(g):results', status: 'MISSING' }),
      expect.objectContaining({ id: '1(f)', status: 'OUTSIDE_RECORDED_SCOPE' }),
      expect.objectContaining({ id: '1(b)', status: 'VERIFY_APPLICABILITY' }),
      expect.objectContaining({ id: '7:alternatives', status: 'MISSING' }),
    ]),
  );
  expect(
    plan.sections.find(({ id }) => id === 'performance-metrics')
      ?.evidenceStatus,
  ).toBe('DOCUMENTED');
});

it('keeps an incomplete classification reviewable and interprets explicit role scope', () => {
  const pending = checkDocumentReadiness('technical_doc', {
    ...inputs,
    regulatory: { ...reviewedHighRisk, reviewStatus: 'PENDING' },
  });
  expect(pending).toMatchObject({
    applicability: 'REQUIRES_REVIEW',
    status: 'partial',
  });
  const deployer = checkDocumentReadiness('technical_doc', {
    ...inputs,
    regulatory: { ...reviewedHighRisk, operatorRoles: ['deployer'] },
  });
  expect(deployer).toMatchObject({
    applicability: 'OUTSIDE_RECORDED_SCOPE',
    applicableChecks: 0,
  });
});

it('blocks a risk draft with no risks while allowing the selected model card draft', () => {
  const model = checkDocumentReadiness('model_card', inputs);
  const risk = checkDocumentReadiness('risk_assessment', inputs);
  expect(model).toMatchObject({
    status: 'partial',
    regulatoryContentVersion: null,
    frameworkKey: 'model-card',
  });
  expect(risk).toMatchObject({ status: 'insufficient' });
  expect(combineDocumentReadiness([model, risk]).generationMode).toBe(
    'gap_only',
  );
  expect(combineDocumentReadiness([model]).generationMode).toBe('draft');
});
