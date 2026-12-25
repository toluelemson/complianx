import type {
  RequirementAnswer,
  RequirementChange,
} from '@complianx/contracts/ai-systems';

type AssessmentInput = {
  answers: unknown;
  questionPack: unknown;
  reason?: string;
};

const roleQuestions: Record<string, string[]> = {
  provider: ['company_role', 'entity_roles'],
  deployer: ['company_role', 'entity_roles'],
  importer: ['company_role', 'entity_roles'],
  transparency: ['transparency_triggers'],
  gpai: ['gpai_involvement'],
};

const riskQuestions = [
  'high_risk_contexts',
  'annex_iii_categories',
  'annex_i_safety_component',
  'art_6_3_exception',
];

const controlsByRole: Record<string, string[]> = {
  provider: [
    ...riskQuestions,
    'documentation_ready',
    'risk_controls_ready',
    'conformity_process_ready',
  ],
  deployer: [...riskQuestions, 'human_oversight_ready'],
  importer: riskQuestions,
};

const scopeQuestions = [
  'is_ai_system',
  'used_in_eu',
  'eu_nexus',
  'intended_use',
  'affected_persons',
  'prohibited_use_cases',
];

const fallbackLabels: Record<string, string> = {
  is_ai_system: 'Does the system use AI?',
  used_in_eu: 'Is the system sold, deployed or used in the EU?',
  eu_nexus: 'EU market or use',
  intended_use: 'Intended use',
  affected_persons: 'People affected',
  company_role: 'Organization’s role',
  entity_roles: 'Organization’s roles',
  prohibited_use_cases: 'Potentially prohibited practices',
  high_risk_contexts: 'Higher-risk use cases',
  annex_iii_categories: 'Annex III use cases',
  annex_i_safety_component: 'Annex I safety component',
  art_6_3_exception: 'Narrow procedural or preparatory task',
  transparency_triggers: 'Direct interaction or generated content',
  gpai_involvement: 'General-purpose AI model involvement',
  documentation_ready: 'Compliance documentation and evidence',
  risk_controls_ready: 'Risk controls and monitoring',
  conformity_process_ready: 'Conformity and registration',
  human_oversight_ready: 'Human oversight of decisions',
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function questions(pack: unknown) {
  const steps = record(pack).steps;
  if (!Array.isArray(steps)) return [];
  return steps.flatMap((step) => {
    const items = record(step).questions;
    return Array.isArray(items) ? items.map(record) : [];
  });
}

function describe(
  key: string,
  value: unknown,
  pack: unknown,
): RequirementAnswer {
  const question = questions(pack).find((item) => item.key === key);
  const options = Array.isArray(question?.options)
    ? question.options.map(record)
    : [];
  const label = (id: string) => {
    const option = options.find((item) => item.value === id);
    if (typeof option?.label === 'string') return option.label;
    return key === 'intended_use' || key === 'affected_persons'
      ? id
      : id.replaceAll('_', ' ');
  };
  let answer = 'Not recorded';
  if (typeof value === 'boolean') answer = value ? 'Yes' : 'No';
  if (typeof value === 'string' && value.trim()) answer = label(value);
  if (Array.isArray(value)) {
    const values = value.filter(
      (item): item is string => typeof item === 'string',
    );
    answer = values.length ? values.map(label).join(', ') : 'None selected';
  }
  return {
    key,
    question:
      typeof question?.label === 'string'
        ? question.label
        : (fallbackLabels[key] ?? key),
    answer,
  };
}

// A requirement has a direct trigger and a wider context. Show the trigger
// on the item, and include contextual changes when comparing assessments.
export function requirementAnswers(role: string, input: AssessmentInput) {
  const facts = record(input.answers);
  const keys = roleQuestions[role] ?? [];
  const direct =
    facts.company_role && keys.includes('company_role')
      ? ['company_role']
      : keys;
  return direct
    .filter((key) => key in facts)
    .map((key) => describe(key, facts[key], input.questionPack));
}

function comparable(value: unknown) {
  return Array.isArray(value)
    ? JSON.stringify([...new Set(value)].sort())
    : JSON.stringify(value);
}

export function compareRequirement(
  role: string,
  previous: AssessmentInput,
  current: AssessmentInput,
  contextChange?: string,
): Pick<RequirementChange, 'kind' | 'reason' | 'answers'> {
  const before = record(previous.answers);
  const after = record(current.answers);
  const keys = [
    ...(roleQuestions[role] ?? []),
    ...scopeQuestions,
    ...(controlsByRole[role] ?? []),
  ];
  const answers = keys
    .filter((key) => {
      if (key === 'entity_roles') {
        // A second operator role has its own obligations. It doesn't alter
        // an existing approval for a role that the organization still holds.
        if (before.company_role && after.company_role) return false;
        if (
          Array.isArray(before[key]) &&
          Array.isArray(after[key]) &&
          before[key].includes(role) &&
          after[key].includes(role)
        )
          return false;
      }
      return comparable(before[key]) !== comparable(after[key]);
    })
    .map((key) => ({
      ...describe(key, after[key], current.questionPack),
      previousAnswer: describe(key, before[key], previous.questionPack).answer,
    }));
  if (!current.reason) {
    return {
      kind: 'REMOVED',
      reason: 'The current assessment no longer suggests this requirement.',
      answers,
    };
  }
  if (!previous.reason)
    return { kind: 'ADDED', reason: current.reason, answers };
  if (contextChange) return { kind: 'CHANGED', reason: contextChange, answers };
  if (!Object.keys(before).length || !Object.keys(after).length) {
    return {
      kind: 'CHANGED',
      reason: 'The earlier answers are unavailable. Review the current basis.',
      answers: [],
    };
  }
  if (answers.length || previous.reason !== current.reason) {
    return { kind: 'CHANGED', reason: current.reason, answers };
  }
  return { kind: 'UNCHANGED', reason: current.reason, answers: [] };
}
