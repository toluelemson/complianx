import type { GeneratedDocumentType } from './document-types';

type FieldRef = `${string}.${string}`;
export type TemplateRequirement = {
  id: string;
  applicableWhen?: FieldRef;
  label: string;
  reference?: string;
  sources: FieldRef[];
};
export type DocumentSectionDefinition = {
  id: string;
  title: string;
  evidenceCategories: string[];
  requirements: TemplateRequirement[];
};
export type DocumentDefinition = {
  id: string;
  version: string;
  frameworkKey: string;
  contentVersion: 'assessment-pack' | 'AI RMF 1.0' | null;
  sections: DocumentSectionDefinition[];
};

function clause(
  id: string,
  label: string,
  sources: FieldRef[] = [],
  applicableWhen?: FieldRef,
): TemplateRequirement {
  return {
    id,
    label,
    reference: `Annex IV ${id.split(':')[0]}`,
    sources: [`annex_iv.${id}`, ...sources],
    applicableWhen,
  };
}

const annexIV: DocumentDefinition = {
  id: 'eu-ai-act-article-11-annex-iv',
  frameworkKey: 'eu-ai-act',
  contentVersion: 'assessment-pack',
  version: '2026-07-27.1',
  sections: [
    {
      id: 'general-description',
      title: 'General system description',
      evidenceCategories: [
        'GENERAL_SYSTEM_DESCRIPTION',
        'INSTRUCTIONS_FOR_USE',
      ],
      requirements: [
        {
          id: 'article11-simplified-eligibility',
          reference: 'Article 11(1)',
          label: 'Recorded eligibility and basis for simplified documentation',
          sources: ['annex_iv.simplifiedEligibilityRecord'],
          applicableWhen: 'annex_iv.usesSimplifiedForm',
        },
        {
          id: 'article11-simplified-form',
          reference: 'Article 11(1)',
          label: 'Version and source of the Commission simplified form used',
          sources: ['annex_iv.commissionFormReference'],
          applicableWhen: 'annex_iv.usesSimplifiedForm',
        },
        {
          id: 'article11-product-documentation',
          reference: 'Article 11(2)',
          label:
            'Combined technical documentation and applicable Section A product requirements',
          sources: ['annex_iv.combinedProductDocumentation'],
          applicableWhen: 'annex_iv.annexISectionAProduct',
        },
        clause('1(a):purpose', 'Intended purpose', [
          'profile.intendedUse',
          'system_overview.purpose',
        ]),
        clause('1(a):provider', 'Provider name', [
          'profile.providerOrDeveloper',
        ]),
        clause(
          '1(a):version',
          'System version and relationship to earlier versions',
        ),
        clause(
          '1(b)',
          'Interactions with external hardware, software and AI systems',
          [],
          'annex_iv.interactsWithExternalSystems',
        ),
        clause(
          '1(c)',
          'Relevant software and firmware versions and update requirements',
        ),
        clause(
          '1(d)',
          'Forms used to place the system on the market or into service',
        ),
        clause('1(e)', 'Intended execution hardware'),
        clause(
          '1(f)',
          'Product component visuals, markings and layout',
          [],
          'annex_iv.isProductComponent',
        ),
        clause('1(g)', 'Deployer user interface'),
        clause(
          '1(h)',
          'Instructions for the deployer and relevant interface information',
          [],
          'annex_iv.deployerInstructionsApplicable',
        ),
      ],
    },
    {
      id: 'development-elements',
      title: 'System elements and development',
      evidenceCategories: [
        'DETAILED_SYSTEM_ELEMENTS',
        'DESIGN_AND_DEVELOPMENT_PROCEDURES',
        'DATA_GOVERNANCE_DOCUMENTATION',
      ],
      requirements: [
        clause('2(a):methods', 'Development methods and steps'),
        clause(
          '2(a):third-party',
          'Use, integration and modification of third-party models or tools',
          [],
          'annex_iv.usesThirdPartyComponents',
        ),
        clause('2(b):logic', 'System logic, algorithms and design rationale'),
        clause(
          '2(b):assumptions',
          'Design assumptions and assumptions about affected people',
        ),
        clause(
          '2(b):outputs',
          'Classification choices, optimization targets, parameters and expected outputs',
        ),
        clause(
          '2(b):tradeoffs',
          'Design trade-offs for applicable Chapter III requirements',
        ),
        clause(
          '2(c)',
          'Component architecture, integration and computing resources',
        ),
        clause(
          '2(d)',
          'Dataset provenance, selection, labelling, cleaning and training methods',
          [],
          'annex_iv.trainingDataRelevant',
        ),
        clause(
          '2(e)',
          'Assessment of oversight and deployer output-interpretation measures',
        ),
        clause(
          '2(f)',
          'Predetermined changes and their continuous conformity measures',
          [],
          'annex_iv.predeterminedChanges',
        ),
        clause(
          '2(g):methods',
          'Validation and testing procedures and dataset characteristics',
        ),
        clause(
          '2(g):results',
          'Accuracy, robustness, impact metrics and signed test logs or reports',
        ),
        clause('2(h)', 'Implemented cybersecurity measures'),
      ],
    },
    {
      id: 'monitoring-function-control',
      title: 'Monitoring, functioning and control',
      evidenceCategories: ['MONITORING_AND_TESTING', 'INSTRUCTIONS_FOR_USE'],
      requirements: [
        clause(
          '3:capabilities',
          'Capabilities, limitations and overall performance',
        ),
        clause('3:groups', 'Expected and group-specific accuracy'),
        clause(
          '3:risks',
          'Foreseeable outcomes and risks to health, safety and fundamental rights',
        ),
        clause(
          '3:controls',
          'Human oversight and deployer interpretation controls',
        ),
        clause(
          '3:input',
          'Input data specifications',
          [],
          'annex_iv.inputSpecificationsApplicable',
        ),
      ],
    },
    {
      id: 'performance-metrics',
      title: 'Appropriateness of performance metrics',
      evidenceCategories: ['MONITORING_AND_TESTING'],
      requirements: [
        clause(
          '4',
          'Why the selected performance metrics suit the system and intended use',
        ),
      ],
    },
    {
      id: 'risk-management',
      title: 'Risk management system',
      evidenceCategories: ['RISK_MANAGEMENT_DOCUMENTATION'],
      requirements: [
        clause(
          '5',
          'Risk management system under Article 9, its methods, controls and records',
        ),
      ],
    },
    {
      id: 'lifecycle-changes',
      title: 'Lifecycle changes',
      evidenceCategories: ['CHANGES_AND_UPDATES'],
      requirements: [
        clause(
          '6',
          'Relevant provider changes throughout the lifecycle or confirmation of the baseline',
        ),
      ],
    },
    {
      id: 'standards',
      title: 'Harmonised standards and other specifications',
      evidenceCategories: ['STANDARDS_APPLIED'],
      requirements: [
        clause(
          '7:standards',
          'Official Journal references and extent of applied harmonised standards',
          [],
          'annex_iv.appliesHarmonisedStandards',
        ),
        clause(
          '7:alternatives',
          'Alternative solutions and references where standards have not been applied',
          [],
          'annex_iv.needsAlternativeSolutions',
        ),
      ],
    },
    {
      id: 'declaration',
      title: 'EU declaration of conformity',
      evidenceCategories: ['EU_DECLARATION_OF_CONFORMITY'],
      requirements: [
        clause(
          '8',
          'Copy of the EU declaration of conformity under Article 47',
        ),
      ],
    },
    {
      id: 'post-market-monitoring',
      title: 'Post-market monitoring',
      evidenceCategories: ['MONITORING_AND_TESTING'],
      requirements: [
        clause(
          '9:system',
          'System for evaluating performance after placement into service',
        ),
        clause('9:plan', 'Post-market monitoring plan under Article 72'),
      ],
    },
  ],
};

function genericSection(
  id: string,
  title: string,
  fields: FieldRef[],
  evidenceCategories: string[],
): DocumentSectionDefinition {
  return {
    id,
    title,
    evidenceCategories,
    requirements: fields.map((field) => ({
      id: `${id}:${field}`,
      label: field.split('.')[1].replace(/([a-z])([A-Z])/g, '$1 $2'),
      sources: [field],
    })),
  };
}

const definitions: Record<GeneratedDocumentType, DocumentDefinition> = {
  technical_doc: annexIV,
  model_card: {
    id: 'model-card',
    frameworkKey: 'model-card',
    contentVersion: null,
    version: '1.0.0',
    sections: [
      genericSection(
        'model-details',
        'Model details',
        ['model_info.modelType', 'model_info.trainingData'],
        ['DETAILED_SYSTEM_ELEMENTS'],
      ),
      genericSection(
        'intended-use',
        'Intended use',
        ['system_overview.purpose', 'system_overview.intendedUsers'],
        ['GENERAL_SYSTEM_DESCRIPTION'],
      ),
      genericSection(
        'limitations',
        'Limitations',
        ['risk_assessment.risks'],
        ['RISK_MANAGEMENT_DOCUMENTATION'],
      ),
      genericSection(
        'performance',
        'Performance',
        ['model_info.metrics'],
        ['MONITORING_AND_TESTING'],
      ),
      genericSection(
        'ethical-considerations',
        'Ethical considerations',
        ['profile.affectedPersons', 'human_oversight.roles'],
        ['RISK_MANAGEMENT_DOCUMENTATION'],
      ),
    ],
  },
  risk_assessment: {
    id: 'risk-assessment',
    frameworkKey: 'risk-assessment',
    contentVersion: null,
    version: '1.0.0',
    sections: [
      genericSection(
        'risk-identification',
        'Risk identification',
        [
          'risk_assessment.risks',
          'risk_assessment.likelihood',
          'risk_assessment.impact',
        ],
        ['RISK_MANAGEMENT_DOCUMENTATION'],
      ),
      genericSection(
        'existing-controls',
        'Existing controls',
        ['risk_assessment.implementedControls'],
        ['RISK_MANAGEMENT_DOCUMENTATION'],
      ),
      genericSection(
        'recommended-mitigations',
        'Recommended mitigations',
        ['human_oversight.roles'],
        ['RISK_MANAGEMENT_DOCUMENTATION'],
      ),
      genericSection(
        'missing-assessments',
        'Missing assessments',
        ['monitoring.monitoringPlan'],
        ['MONITORING_AND_TESTING'],
      ),
    ],
  },
  nist_rmf_profile: {
    id: 'nist-ai-rmf-profile',
    frameworkKey: 'nist-ai-rmf',
    contentVersion: 'AI RMF 1.0',
    version: '1.0.0',
    sections: [
      genericSection(
        'govern',
        'Govern',
        ['human_oversight.roles', 'data_governance.privacy'],
        ['DATA_GOVERNANCE_DOCUMENTATION'],
      ),
      genericSection(
        'map',
        'Map',
        ['system_overview.purpose', 'risk_assessment.risks'],
        ['GENERAL_SYSTEM_DESCRIPTION'],
      ),
      genericSection(
        'measure',
        'Measure',
        ['model_info.metrics'],
        ['MONITORING_AND_TESTING'],
      ),
      genericSection(
        'manage',
        'Manage',
        ['monitoring.monitoringPlan'],
        ['MONITORING_AND_TESTING'],
      ),
    ],
  },
};

export function getDocumentDefinition(
  type: GeneratedDocumentType,
): DocumentDefinition {
  return definitions[type];
}
