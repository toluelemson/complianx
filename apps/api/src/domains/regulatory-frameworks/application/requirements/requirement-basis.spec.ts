import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compareRequirement, requirementAnswers } from './requirement-basis';

const questionPack: unknown = JSON.parse(
  readFileSync(
    resolve(
      __dirname,
      '../../infrastructure/public-eu-ai-act/seeds/eu-ai-act-v2.questions.json',
    ),
    'utf8',
  ),
);

const system = {
  is_ai_system: true,
  used_in_eu: true,
  company_role: 'provider',
  intended_use: 'Assess loan applications',
  affected_persons: 'Applicants',
  transparency_triggers: ['chatbot_interaction'],
};

function input(answers: Record<string, unknown>, reason = 'Current control') {
  return { answers, questionPack, reason };
}

describe('Requirement basis', () => {
  it('uses the labels from each saved questionnaire for an edited disclosure', () => {
    const current = input({
      ...system,
      transparency_triggers: ['synthetic_content'],
    });
    expect(requirementAnswers('transparency', current)).toEqual([
      {
        key: 'transparency_triggers',
        question:
          'Does your AI generate content or interact directly with people?',
        answer: 'It generates or manipulates synthetic content',
      },
    ]);
    expect(
      compareRequirement('transparency', input(system), current),
    ).toMatchObject({
      kind: 'CHANGED',
      answers: [
        {
          previousAnswer: 'People interact with it like a chatbot or assistant',
          answer: 'It generates or manipulates synthetic content',
        },
      ],
    });
    expect(compareRequirement('provider', input(system), current).kind).toBe(
      'UNCHANGED',
    );
  });

  it('preserves a previous role when another role is added or an answer is reordered', () => {
    const previous = input({
      entity_roles: ['provider'],
      transparency_triggers: ['chatbot_interaction', 'synthetic_content'],
    });
    const updated = input({
      entity_roles: ['deployer', 'provider'],
      transparency_triggers: ['synthetic_content', 'chatbot_interaction'],
    });
    expect(compareRequirement('provider', previous, updated).kind).toBe(
      'UNCHANGED',
    );
    expect(compareRequirement('transparency', previous, updated).kind).toBe(
      'UNCHANGED',
    );
    expect(
      compareRequirement(
        'deployer',
        { ...previous, reason: undefined },
        updated,
      ),
    ).toMatchObject({
      kind: 'ADDED',
      answers: [
        {
          key: 'entity_roles',
          previousAnswer: 'provider',
          answer: 'deployer, provider',
        },
      ],
    });
  });

  it('distinguishes a new control from a change to the whole system', () => {
    const risk = input({ ...system, risk_controls_ready: false });
    expect(compareRequirement('provider', input(system), risk)).toMatchObject({
      kind: 'CHANGED',
      answers: [{ key: 'risk_controls_ready', answer: 'No' }],
    });
    expect(compareRequirement('transparency', input(system), risk).kind).toBe(
      'UNCHANGED',
    );
    const changed = input({
      ...system,
      affected_persons: 'Business customers',
    });
    for (const role of ['provider', 'transparency']) {
      expect(compareRequirement(role, input(system), changed)).toMatchObject({
        kind: 'CHANGED',
        answers: [
          {
            key: 'affected_persons',
            previousAnswer: 'Applicants',
            answer: 'Business customers',
          },
        ],
      });
    }
  });

  it('requires a new decision when historical inputs are missing or the legal version changes', () => {
    const current = input(system);
    expect(compareRequirement('provider', input({}), current).kind).toBe(
      'CHANGED',
    );
    expect(
      compareRequirement(
        'provider',
        current,
        current,
        'New regulatory content',
      ),
    ).toEqual({
      kind: 'CHANGED',
      answers: [],
      reason: 'New regulatory content',
    });
  });
});
