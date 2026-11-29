import { ConfigService } from '@nestjs/config';
import { LlmAuthenticationError, LlmService } from './llm.service';
import {
  GeneratedDocumentSection,
  LlmDocumentOutputError,
  parseDocumentSection,
  type DocumentRegulatoryContext,
} from './document-output';
import axios from 'axios';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const regulatory: DocumentRegulatoryContext = {
  assessmentId: 'qa-assessment',
  classificationId: 'qa-classification',
  assessmentVersion: 1,
  category: 'HIGH_RISK',
  reviewStatus: 'PENDING',
  regulatoryContentVersion: 'qa-pack-1',
  ruleSetVersion: 'qa-rules-1',
  operatorRoles: ['provider'],
  rationale: ['Recruitment screening is a recorded risk signal.'],
  legalReferences: ['Annex III(4)'],
  missingInformation: ['Complete the recorded validation results.'],
  reviewIssues: ['The assessor has flagged conflicting input.'],
  obligations: [
    {
      id: 'qa-requirement',
      title: 'Human oversight',
      legalReference: 'Annex III(4)',
      applicabilityReason: null,
      status: 'NOT_STARTED',
      approvalState: 'DRAFT',
    },
  ],
};
const evidence = [
  {
    artifactId: 'qa-artifact',
    version: 2,
    citationKey: 'QA-EVIDENCE',
    passageId: 'p1',
  },
];
const output = {
  claims: [
    {
      text: 'The company reports that a reviewer can correct a recommendation.',
      claimType: 'CUSTOMER_ASSERTION',
      supportStatus: 'UNSUPPORTED',
      requirementIds: ['qa-requirement'],
      evidenceReferences: evidence,
    },
  ],
  regulatoryReferences: [{ reference: 'Annex III(4)' }],
  missingInformation: [{ description: 'Provide a reviewer test record.' }],
};
const response = (content: string) => ({
  data: { choices: [{ message: { content } }] },
});

describe('LlmService', () => {
  const post = jest.fn();
  const config = new ConfigService({
    LLM_BASE_URL: 'https://llm.local',
    LLM_API_KEY: 'key',
    LLM_MODEL: 'mock-model',
  });
  beforeEach(() => {
    jest.resetAllMocks();
    mockedAxios.create.mockReturnValue({ post } as never);
  });

  it('renders a draft with the recorded classification and unverified claims', async () => {
    post.mockResolvedValue(response(JSON.stringify(output)));
    const markdown = await new LlmService(config).generate(
      'technical',
      {},
      regulatory,
      evidence,
    );
    expect(markdown).toContain('Category:** HIGH\\_RISK');
    expect(markdown).toContain('qa\\-rules\\-1');
    expect(markdown).toContain('Customer assertion (unverified)');
    expect(markdown).toContain('flagged conflicting input');
    expect(post).toHaveBeenCalledWith(
      '/v1/chat/completions',
      expect.objectContaining({ model: 'mock-model' }),
    );
  });

  it('makes one correction attempt for invalid provider output', async () => {
    post
      .mockResolvedValueOnce(response('malformed'))
      .mockResolvedValue(response(JSON.stringify(output)));
    await expect(
      new LlmService(config).generate('model_card', {}, regulatory, evidence),
    ).resolves.toContain('Model details');
    expect(post).toHaveBeenCalledTimes(6);
  });

  it('reports an invalid reference for Manage and accepts a corrected response', async () => {
    post
      .mockResolvedValueOnce(
        response(
          JSON.stringify({
            ...output,
            regulatoryReferences: [{ reference: 'Invented reference' }],
          }),
        ),
      )
      .mockResolvedValueOnce(response(JSON.stringify(output)));

    const service = new LlmService(config);
    const generateManage = () =>
      service.generateDraftSection(
        'nist_rmf',
        { id: 'manage', title: 'Manage' },
        () => ({ input: {}, regulatory, evidence }),
        undefined,
        1,
      );

    await expect(generateManage()).rejects.toMatchObject({
      section: 'Manage',
      reason: 'regulatory_reference',
    });
    await expect(generateManage()).resolves.toMatchObject({
      id: 'manage',
      generationStatus: 'GENERATED',
    });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('fails after bounded attempts when the provider keeps sending invalid output', async () => {
    post.mockResolvedValue(response('{"claims":[{}]}'));
    await expect(
      new LlmService(config).generate('model_card', {}, regulatory, evidence),
    ).rejects.toBeInstanceOf(LlmDocumentOutputError);
    expect(post).toHaveBeenCalledTimes(6);
  });

  it('checkpoints successful siblings of a failed section and charges usage only for provider responses', async () => {
    const saved = new Map();
    const control = {
      checkActive: jest.fn(),
      load: jest.fn((id: string) => saved.get(id)),
      save: jest.fn((section: { id: string }) => {
        saved.set(section.id, section);
        return section;
      }),
      recordUsage: jest.fn(),
    };
    const template = [
      { id: 'first', title: 'First' },
      { id: 'second', title: 'Second' },
    ];
    const good = response(JSON.stringify(output));
    Object.assign(good.data, {
      usage: { prompt_tokens: 250, completion_tokens: 50 },
    });
    let fail = true;
    post.mockImplementation(
      async (_path, request: { messages: Array<{ content: string }> }) =>
        fail && request.messages[1].content.includes('Section: First.')
          ? response('incomplete')
          : good,
    );
    const service = new LlmService(
      new ConfigService({
        LLM_BASE_URL: 'https://llm.local',
        LLM_API_KEY: 'key',
        LLM_INPUT_COST_PER_MILLION: '2',
        LLM_OUTPUT_COST_PER_MILLION: '10',
      }),
    );
    const generate = () =>
      service.generateDraft(
        'model_card',
        regulatory,
        () => ({ input: {}, regulatory, evidence }),
        template,
        control as never,
      );
    await expect(generate()).rejects.toBeInstanceOf(LlmDocumentOutputError);
    expect(saved.has('second')).toBe(true);
    expect(saved.has('first')).toBe(false);
    expect(post).toHaveBeenCalledTimes(3);
    expect(control.recordUsage).toHaveBeenCalledWith('second', {
      inputTokens: 250,
      outputTokens: 50,
      estimatedCostUsd: 0.001,
    });
    fail = false;
    const result = await generate();
    expect(result.sections.map(({ id }) => id)).toEqual(['first', 'second']);
    expect(post).toHaveBeenCalledTimes(4);
  });

  it('throws a typed error when the provider rejects document credentials', async () => {
    post.mockRejectedValue({ response: { status: 401 } });
    await expect(
      new LlmService(config).generate('model_card', {}),
    ).rejects.toBeInstanceOf(LlmAuthenticationError);
  });
});

describe('document output validation', () => {
  it('identifies the rejected rule without exposing the generated text', () => {
    const invalid = {
      ...output,
      claims: [{ ...output.claims[0], text: 'The system is fully compliant.' }],
    };
    expect(() =>
      parseDocumentSection(
        JSON.stringify(invalid),
        'Manage',
        GeneratedDocumentSection,
        regulatory,
        evidence,
      ),
    ).toThrow(expect.objectContaining({ reason: 'legal_verdict' }));
  });

  it.each([
    {
      ...output,
      claims: [
        {
          ...output.claims[0],
          evidenceReferences: [
            { ...evidence[0], passageId: 'invented-passage' },
          ],
        },
      ],
    },
    { ...output, extra: 'unexpected' },
    { ...output, claims: [[output.claims[0]]] },
    {
      ...output,
      claims: [
        {
          ...output.claims[0],
          evidenceReferences: [
            { ...evidence[0], artifactId: 'other-project-artifact' },
          ],
        },
      ],
    },
    {
      ...output,
      claims: [
        {
          ...output.claims[0],
          evidenceReferences: [{ ...evidence[0], version: 1 }],
        },
      ],
    },
    {
      ...output,
      claims: [{ ...output.claims[0], supportStatus: 'SUPPORTED' }],
    },
    {
      ...output,
      claims: [{ ...output.claims[0], text: 'The system is fully compliant.' }],
    },
    { ...output, regulatoryReferences: [{ reference: 'Invented reference' }] },
  ])('rejects invalid or unsupported section content', (invalid) => {
    expect(() =>
      parseDocumentSection(
        JSON.stringify(invalid),
        'Overview',
        GeneratedDocumentSection,
        regulatory,
        evidence,
      ),
    ).toThrow(LlmDocumentOutputError);
  });
});
