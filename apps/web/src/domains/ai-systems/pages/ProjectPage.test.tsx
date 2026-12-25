import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectPage from './ProjectPage';
import * as aiSystemsApi from '../api';

vi.mock('@/app/providers/AuthContext', () => ({
  useAuth: () => ({
    token: 'test-token',
    user: {
      id: 'owner-1',
      email: 'owner@example.com',
      role: 'USER',
      companies: [],
    },
    activeCompanyId: 'company-1',
    setActiveCompany: vi.fn(),
  }),
}));

vi.mock('@/app/layout/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../components/WizardSidebar', () => ({
  WizardSidebar: ({
    setActiveStepId,
  }: {
    setActiveStepId: (id: string) => void;
  }) => (
    <button type="button" onClick={() => setActiveStepId('review_generate')}>
      Review &amp; Generate
    </button>
  ),
}));

vi.mock('@/domains/reports/components/TemplateLibraryModal', () => ({
  default: () => null,
}));

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof aiSystemsApi>('../api');
  return {
    ...actual,
    getProject: vi.fn(),
    getProjectSections: vi.fn(),
    getProjectDocuments: vi.fn(),
    listDocumentGenerationRuns: vi.fn(),
    manageDocumentGenerationRun: vi.fn(),
    getGenerationReadiness: vi.fn(),
    regenerateProjectDocument: vi.fn(),
    getDocumentTraceability: vi.fn().mockResolvedValue({requirements: [], sections: [], evidence: [], decisions: []}),
    downloadDocument: vi.fn().mockResolvedValue(new Blob()),
    listTemplates: vi.fn(),
    listProjectReminders: vi.fn(),
    listProjectReviewers: vi.fn(),
    getBillingPlan: vi.fn(),
    getBillingUsage: vi.fn(),
    getSectionAutosave: vi.fn(),
    saveProjectSection: vi.fn(),
    createTemplate: vi.fn(),
    runProjectWorkflowAction: vi.fn(),
  };
});

const mockedApi = vi.mocked(aiSystemsApi);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/projects/project-1']}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  mockedApi.getProject.mockResolvedValue({
    id: 'project-1',
    name: 'Test system',
    companyId: 'company-1',
    viewerRole: 'OWNER',
    workflowStatus: 'DRAFT',
    workflowVersion: 1,
    owner: { email: 'owner@example.com' },
    createdAt: '2026-01-01T00:00:00.000Z',
  } as never);
  mockedApi.getProjectSections.mockResolvedValue(
    [
      [
        'system_overview',
        {
          purpose: 'Complete',
          intendedUsers: 'Users',
          deploymentContext: 'Cloud',
        },
      ],
      [
        'model_info',
        {
          modelType: 'Classifier',
          trainingData: 'Dataset',
          metrics: 'Accuracy',
        },
      ],
      [
        'data_governance',
        {
          dataSources: 'Sources',
          qualityChecks: 'Checks',
          privacy: 'Controls',
        },
      ],
      ['risk_assessment', { risks: 'Risks', likelihood: 'Low', impact: 'Low' }],
      ['human_oversight', { roles: 'Owner', escalations: 'Process' }],
      ['monitoring', { monitoringPlan: 'Plan', maintenance: 'Monthly' }],
    ].map(([name, content]) => ({
      id: `${name}-section`,
      name,
      content,
      updatedAt: '2026-01-01T00:00:00.000Z',
      comments: [],
      artifacts: [],
    })) as never,
  );
  mockedApi.getProjectDocuments.mockResolvedValue([]);
  mockedApi.listDocumentGenerationRuns.mockResolvedValue([]);
  mockedApi.getGenerationReadiness.mockResolvedValue({
    status: 'ready',
    score: 100,
    summary: 'Ready for generation',
    missingCriticalFields: [],
    weakSections: [],
  } as never);
  mockedApi.listTemplates.mockResolvedValue([]);
  mockedApi.listProjectReminders.mockResolvedValue([]);
  mockedApi.listProjectReviewers.mockResolvedValue([
    { id: 'reviewer-1', email: 'reviewer@example.com', role: 'REVIEWER' },
  ] as never);
  mockedApi.getBillingPlan.mockResolvedValue({
    plan: 'PRO',
    limits: { docs: 10 },
  } as never);
  mockedApi.getBillingUsage.mockResolvedValue({ docsGenerated: 0 } as never);
  mockedApi.getSectionAutosave.mockResolvedValue(null);
  mockedApi.createTemplate.mockResolvedValue({} as never);
  mockedApi.saveProjectSection.mockImplementation(async (_projectId, payload) => {
    const section = {
      id: `${payload.name}-section`,
      name: payload.name,
      content: payload.content,
      updatedAt: '2026-09-24T12:00:00.000Z',
      comments: [],
      artifacts: [],
    };
    mockedApi.getProjectSections.mockResolvedValue([section] as never);
    return section as never;
  });
  mockedApi.runProjectWorkflowAction.mockResolvedValue({} as never);
});

describe('document generation', () => {
  it('renders saved generation progress on first load and resumes the saved run', async () => {
    mockedApi.listDocumentGenerationRuns.mockResolvedValue([
      {
        id: 'incomplete-qa-run',
        runId: 'worker-qa-run',
        workflowVersion: '2.0.0',
        operationId: 'test-op',
        documentTypes: ['model_card'],
        sectionId: null,
        state: 'FAILED',
        phase: 'GENERATING',
        attempt: 1,
        sections: [
          { documentType: 'model_card', sectionId: 'scope', state: 'FAILED' },
        ],
        completedSections: 2,
        totalSections: 5,
        failedSections: 1,
        pendingSections: 2,
        runningSections: 0,
        progress: 40,
        completedDocuments: 0,
        failureCode: 'INVALID_DOCUMENT_OUTPUT',
        usage: {
          modelCalls: 2,
          inputTokens: 20,
          outputTokens: 10,
          estimatedCostUsd: null,
        },
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    mockedApi.manageDocumentGenerationRun.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Review & Generate' }),
    );
    expect(await screen.findByText(/2 of 5 sections · 1 failed/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Resume generation' }));
    await waitFor(() =>
      expect(mockedApi.manageDocumentGenerationRun).toHaveBeenCalledWith(
        'project-1',
        'incomplete-qa-run',
        'retry',
      ),
    );
    expect(mockedApi.regenerateProjectDocument).not.toHaveBeenCalled();
  });

  it('shows the server generation progress and current stage on a fresh project visit', async () => {
    mockedApi.listDocumentGenerationRuns.mockResolvedValue([
      {
        id: 'still-rendering',
        runId: 'worker-progress-1',
        workflowVersion: '2.0.0',
        operationId: 'model-render',
        documentTypes: ['model_card'],
        sectionId: null,
        state: 'RUNNING',
        phase: 'RENDERING',
        attempt: 1,
        sections: [],
        completedSections: 5,
        totalSections: 5,
        failedSections: 0,
        pendingSections: 0,
        runningSections: 0,
        completedDocuments: 0,
        progress: 99,
        failureCode: null,
        usage: {
          modelCalls: 3,
          inputTokens: 100,
          outputTokens: 20,
          estimatedCostUsd: null,
        },
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Review & Generate' }),
    );
    const progress = await screen.findByRole('progressbar', {
      name: 'Generation progress for Model Card',
    });
    expect(progress).toHaveAttribute('value', '99');
    expect(
      screen.getByText(/Rendering files · 5 of 5 sections · 0 saved versions/),
    ).toBeVisible();
  });

  it('queues a new draft for the selected document version', async () => {
    mockedApi.getProjectDocuments.mockResolvedValue([
      {
        id: 'saved-model-card',
        type: 'model_card',
        url: 'saved.pdf',
        version: 3,
        approvalState: 'APPROVED',
        lifecycleStatus: 'CURRENT',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    mockedApi.regenerateProjectDocument.mockResolvedValue({
      runId: 'qa-job',
      operationId: 'qa-operation',
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Review & Generate' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: /Model Card.*Version 3/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Generate new version' }));
    const confirm = await screen.findByRole('button', { name: 'Generate new version' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(mockedApi.regenerateProjectDocument).toHaveBeenCalledWith(
        'project-1',
        'saved-model-card',
      ),
    );
    expect(screen.getByText(/Version 3 ·/)).toBeInTheDocument();
  });
});

describe('ProjectPage integration', () => {
  it('keeps System Overview values visible after saving', async () => {
    renderPage();

    const purpose = await screen.findByLabelText('Purpose');
    await waitFor(() => {
      expect(screen.getByLabelText('Intended Users')).toHaveValue('Users');
      expect(screen.getByLabelText('Deployment Context')).toHaveValue('Cloud');
    });
    fireEvent.change(purpose, { target: { value: 'Updated purpose' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Section' }));

    await waitFor(() =>
      expect(mockedApi.saveProjectSection).toHaveBeenCalledWith('project-1', {
        name: 'system_overview',
        content: {
          purpose: 'Updated purpose',
          intendedUsers: 'Users',
          deploymentContext: 'Cloud',
        },
      }),
    );
    expect(screen.getByLabelText('Purpose')).toHaveValue('Updated purpose');
    expect(screen.getByLabelText('Intended Users')).toHaveValue('Users');
  });

  it('hydrates saved values after the section request arrives', async () => {
    let resolveSections!: (value: unknown) => void;
    mockedApi.getProjectSections.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSections = resolve;
        }) as never,
    );
    renderPage();

    const purpose = await screen.findByLabelText('Purpose');
    fireEvent.change(purpose, { target: { value: 'Temporary browser value' } });
    resolveSections(
      [
        [
          'system_overview',
          {
            purpose: 'Saved purpose',
            intendedUsers: 'Saved users',
            deploymentContext: 'Saved context',
          },
        ],
      ].map(([name, content]) => ({
        id: `${name}-section`,
        name,
        content,
        updatedAt: '2026-09-24T13:33:41.881Z',
        comments: [],
        artifacts: [],
      })),
    );

    await waitFor(() =>
      expect(screen.getByLabelText('Purpose')).toHaveValue('Saved purpose'),
    );
    expect(screen.getByLabelText('Intended Users')).toHaveValue('Saved users');
    expect(screen.getByLabelText('Deployment Context')).toHaveValue(
      'Saved context',
    );
  });

  it('does not overwrite a section with an empty save', async () => {
    mockedApi.getProjectSections.mockResolvedValueOnce(
      [
        ['system_overview', {}],
        [
          'model_info',
          {
            modelType: 'Classifier',
            trainingData: 'Dataset',
            metrics: 'Accuracy',
          },
        ],
        [
          'data_governance',
          {
            dataSources: 'Sources',
            qualityChecks: 'Checks',
            privacy: 'Controls',
          },
        ],
        [
          'risk_assessment',
          { risks: 'Risks', likelihood: 'Low', impact: 'Low' },
        ],
        ['human_oversight', { roles: 'Owner', escalations: 'Process' }],
        ['monitoring', { monitoringPlan: 'Plan', maintenance: 'Monthly' }],
      ].map(([name, content]) => ({
        id: `${name}-section`,
        name,
        content,
        updatedAt: '2026-01-01T00:00:00.000Z',
        comments: [],
        artifacts: [],
      })) as never,
    );
    renderPage();

    await screen.findByLabelText('Purpose');
    fireEvent.click(screen.getByRole('button', { name: 'Save Section' }));

    await waitFor(() =>
      expect(mockedApi.saveProjectSection).not.toHaveBeenCalled(),
    );
  });

  it('opens and submits the template dialog', async () => {
    renderPage();

    await screen.findByDisplayValue('Complete');
    fireEvent.click(screen.getByText('Templates'));
    const saveButton = await screen.findByRole('button', {
      name: 'Save as template',
    });
    fireEvent.click(saveButton);

    const nameInput = screen.getByLabelText('Template name');
    fireEvent.change(nameInput, { target: { value: 'Governance template' } });
    fireEvent.submit(nameInput);

    await waitFor(() => {
      expect(mockedApi.createTemplate).toHaveBeenCalledWith({
        name: 'Governance template',
        sectionName: 'system_overview',
        content: {
          purpose: 'Complete',
          intendedUsers: 'Users',
          deploymentContext: 'Cloud',
        },
      });
    });
    expect(
      screen.queryByRole('dialog', { name: 'Save as template' }),
    ).not.toBeInTheDocument();
  });

  it('allows an owner with complete sections to submit for review', async () => {
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Review & Generate' }),
    );

    const submitButton = await screen.findByRole('button', {
      name: 'Send for review',
    });
    const reviewer = await screen.findByRole('combobox', { name: 'Reviewer' });
    await screen.findByRole('option', { name: 'reviewer@example.com' });
    fireEvent.change(reviewer, { target: { value: 'reviewer-1' } });
    await waitFor(() => expect(submitButton).toBeEnabled());
    expect(screen.getByRole('combobox', { name: 'Approver' })).toHaveValue('');
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(mockedApi.runProjectWorkflowAction).toHaveBeenCalledWith({
        endpoint: '/projects/project-1/workflow/submit',
        body: {
          reviewerId: 'reviewer-1',
          approverId: undefined,
          note: undefined,
          expectedVersion: 1,
        },
      });
    });
  });
});
