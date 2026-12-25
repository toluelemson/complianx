import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectQuestionnairePage from './ProjectQuestionnairePage';
import * as aiSystemsApi from '../api';
import { loadPublicQuestionPack } from '@/domains/regulatory-frameworks/api';

vi.mock('@/app/providers/AuthContext', () => ({
  useAuth: () => ({
    token: 'test-token',
    initializing: false,
    activeCompanyId: 'company-1',
  }),
}));

vi.mock('@/app/layout/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/domains/regulatory-frameworks/api', () => ({
  loadPublicQuestionPack: vi.fn(),
}));

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof aiSystemsApi>('../api');
  return {
    ...actual,
    getPreliminaryClassification: vi.fn(),
    getProject: vi.fn(),
    listAssessmentAnswers: vi.fn(),
    listProjectObligations: vi.fn(),
    createProjectAssessment: vi.fn(),
    saveAssessmentAnswers: vi.fn(),
    classifyAssessment: vi.fn(),
  };
});

const mockedApi = vi.mocked(aiSystemsApi);
const mockedLoadPack = vi.mocked(loadPublicQuestionPack);

beforeEach(() => {
  vi.clearAllMocks();
  mockedLoadPack.mockResolvedValue({
    questionPack: {
      key: 'eu-ai-act',
      version: '1.0.0',
      title: 'EU AI Act',
      steps: [],
    },
  } as never);
  mockedApi.getPreliminaryClassification.mockResolvedValue({
    id: 'classification-1',
    assessmentId: 'assessment-1',
    category: 'action_required',
    reviewStatus: 'PENDING',
    regulatoryContentVersion: '2026.1',
    resultSnapshot: {
      high_risk: true,
      operator_roles: ['provider'],
      summary_sentence: 'The answers indicate a likely high-risk use.',
    },
  });
  mockedApi.getProject.mockResolvedValue({
    id: 'project-1',
    name: 'Assessment test',
    viewerRole: 'OWNER',
    sections: [],
    documents: [],
    deploymentGeography: 'European Union',
    operatorRoles: ['provider'],
  } as never);
  mockedApi.listAssessmentAnswers.mockResolvedValue([]);
  mockedApi.listProjectObligations.mockResolvedValue([
    { id: 'one', approvalState: 'DRAFT', obligation: { title: 'Human oversight' } },
    { id: 'two', approvalState: 'APPROVED', obligation: { title: 'Provider documentation' } },
  ] as never);
});

function renderQuestionnaire() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/projects/project-1/classification']}>
        <Routes>
          <Route
            path="/projects/:projectId/classification"
            element={<ProjectQuestionnairePage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('EU AI Act onboarding result', () => {
  it('explains the preliminary result and leads to applicable requirements', async () => {
    renderQuestionnaire();

    expect(
      await screen.findByText('Here is what likely applies'),
    ).toBeVisible();
    expect(screen.getByText('Provider')).toBeVisible();
    expect(screen.getByText('High-risk')).toBeVisible();
    expect(await screen.findByText('2')).toBeVisible();
    expect(screen.getByText('Human review required')).toBeVisible();
    expect(screen.getByText('Neuraldocx interpretation')).toBeVisible();
    expect(screen.getByText(/not legal advice/i)).toBeVisible();
    expect(screen.getByText('Outside this result')).toBeVisible();
    fireEvent.click(screen.getByText('Outside this result'));
    expect(
      screen.getByText(/institutional enforcement, penalties/i),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Continue to requirements' }),
    ).toHaveAttribute('href', '/projects/project-1/requirements');
    expect(mockedApi.createProjectAssessment).not.toHaveBeenCalled();
  });
  it('explains changed and removed requirements and links to the affected item', async () => {
    const result = await mockedApi.getPreliminaryClassification('project-1');
    const project = await mockedApi.getProject('project-1');
    mockedApi.getProject.mockResolvedValue({
      ...project,
      reviewer: { id: 'reviewer-1', email: 'reviewer@example.com' },
    } as never);
    mockedApi.listProjectObligations.mockResolvedValue([
      {
        id: 'one',
        approvalState: 'READY_FOR_REVIEW',
        owner: { id: 'owner-1', email: 'owner@example.com' },
        obligation: { catalogueId: 'notice' },
      },
      {
        id: 'two',
        approvalState: 'APPROVED',
        obligation: { catalogueId: 'provider' },
      },
    ] as never);
    mockedApi.getPreliminaryClassification.mockResolvedValue({
      ...result!,
      resultSnapshot: {
        ...result?.resultSnapshot,
        requirementChanges: {
          previousClassificationId: 'previous',
          previousDate: '2026-03-01',
          requirements: [
            {
              title: 'Transparency notice',
              catalogueId: 'notice',
              article: 'Art. 50',
              kind: 'CHANGED',
              previouslyApproved: true,
              reason: 'People need a disclosure.',
              answers: [
                {
                  key: 'transparency_triggers',
                  question: 'Does your AI generate content?',
                  previousAnswer: 'Chatbot',
                  answer: 'Generated content',
                },
              ],
            },
            {
              title: 'Provider documentation',
              catalogueId: 'provider',
              article: 'Art. 16',
              kind: 'UNCHANGED',
              previouslyApproved: true,
              reason: '',
              answers: [],
            },
            {
              title: 'Importer checks',
              catalogueId: 'importer',
              article: 'Art. 23',
              kind: 'REMOVED',
              previouslyApproved: true,
              reason: 'Importer role removed.',
              answers: [],
            },
          ],
        },
      },
    });
    renderQuestionnaire();
    expect(await screen.findByText('Previous answer')).toBeVisible();
    expect(screen.getByText('Chatbot')).toBeVisible();
    expect(screen.getByText('Generated content')).toBeVisible();
    expect(
      await screen.findByText(
        /Approval needs another review · reviewer@example.com/,
      ),
    ).toBeVisible();
    expect(await screen.findByText('Owner · owner@example.com')).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Open requirement' }),
    ).toHaveAttribute(
      'href',
      '/projects/project-1/requirements#requirement-one',
    );
    expect(screen.getByText('Importer role removed.')).toBeVisible();
    fireEvent.click(screen.getByText('Unchanged requirements (1)'));
    expect(screen.getByText('Approval retained')).toBeVisible();
  });

  it('resumes saved reassessment answers and excludes a now-hidden answer on save', async () => {
    const result = await mockedApi.getPreliminaryClassification('project-1');
    mockedApi.getPreliminaryClassification.mockResolvedValue({
      ...result!,
      reviewStatus: 'REVIEWED',
      assessment: {
        status: 'FINALIZED',
        answers: { is_ai_system: true, transparency_triggers: [] },
      },
      draft: {
        id: 'draft-1',
        answers: {
          is_ai_system: true,
          transparency_triggers: ['chatbot_interaction'],
        },
      },
    });
    mockedLoadPack.mockResolvedValue({
      questionPack: {
        steps: [
          {
            key: 'scope',
            title: 'Scope',
            questions: [
              {
                key: 'is_ai_system',
                type: 'boolean',
                label: 'Uses AI',
                required: true,
              },
              {
                key: 'transparency_triggers',
                type: 'multi',
                label: 'Direct interaction',
                required: false,
                visibleWhen: { all: [{ fact: 'is_ai_system', equals: true }] },
                options: [
                  {
                    key: 'chatbot_interaction',
                    value: 'chatbot_interaction',
                    label: 'Chatbot',
                  },
                ],
              },
            ],
          },
        ],
      },
    } as never);
    mockedApi.saveAssessmentAnswers.mockResolvedValue({});
    renderQuestionnaire();
    const resume = await screen.findByRole('button', {
      name: 'Resume reassessment',
    });
    await waitFor(() => expect(resume).toBeEnabled());
    fireEvent.click(resume);
    expect(
      await screen.findByRole('checkbox', { name: 'Chatbot' }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(screen.queryByRole('checkbox', { name: 'Chatbot' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save progress' }));
    await waitFor(() =>
      expect(mockedApi.saveAssessmentAnswers).toHaveBeenCalledWith(
        'project-1',
        'draft-1',
        { is_ai_system: false, used_in_eu: true, company_role: 'provider' },
      ),
    );
    expect(mockedApi.createProjectAssessment).not.toHaveBeenCalled();
  });
});
