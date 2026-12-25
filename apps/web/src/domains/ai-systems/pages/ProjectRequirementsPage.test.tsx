import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectCompliancePage from './ProjectCompliancePage';
import * as api from '../api';

vi.mock('@/app/providers/AuthContext', () => ({
  useAuth: () => ({
    token: 'token',
    initializing: false,
    activeCompanyId: 'company-1',
  }),
}));
vi.mock('@/app/layout/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof api>('../api');
  return {
    ...actual,
    getProject: vi.fn(),
    uploadArtifact: vi.fn(),
    saveProjectSection: vi.fn(),
    linkObligationEvidence: vi.fn(),
    reviewArtifact: vi.fn(),
    listProjectObligations: vi.fn(),
    listProjectFindings: vi.fn(),
    listProjectReviewers: vi.fn(),
    listObligationEvidence: vi.fn(),
    updateProjectObligation: vi.fn(),
  };
});

const mockedApi = vi.mocked(api);

function renderRequirements(path = '/projects/project-1/requirements') {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/projects/:projectId/requirements"
            element={<ProjectCompliancePage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function project(viewerRole: 'OWNER' | 'REVIEWER' | 'MEMBER' = 'OWNER') {
  return {
    id: 'project-1',
    name: 'Loan approval',
    createdAt: '2026-01-01',
    viewerRole,
    sections: [],
    documents: [],
  } as Awaited<ReturnType<typeof api.getProject>>;
}

const pendingFile: api.ObligationEvidenceLink = {
  id: 'link-1',
  linkType: 'SUPPORTING',
  artifact: {
    id: 'file-1',
    originalName: 'oversight.txt',
    citationKey: 'E-1',
    status: 'PENDING',
    version: 1,
  },
};

describe('Project requirements ownership', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedApi.getProject.mockResolvedValue(project());
    mockedApi.listProjectFindings.mockResolvedValue([]);
    mockedApi.listProjectObligations.mockResolvedValue([
      {
        id: 'req-1',
        status: 'NOT_STARTED',
        approvalState: 'DRAFT',
        priority: 'MEDIUM',
        obligation: {
          title: 'Human oversight',
          key: 'oversight',
          catalogueId: 'EU-AIA-ART-14-HUMAN-OVERSIGHT',
          aiActArticle: 'Art. 14',
          trustworthinessPrinciple: 'HUMAN_OVERSIGHT',
          architectureElements: ['Operator console', 'Escalation workflow'],
          verificationMethod: 'Test the human override procedure',
        },
      },
    ] as never);
    mockedApi.listProjectReviewers.mockResolvedValue([
      { id: 'member-1', email: 'owner@example.com', role: 'ADMIN' },
    ] as never);
    mockedApi.listObligationEvidence.mockResolvedValue([]);
    mockedApi.updateProjectObligation.mockResolvedValue({} as never);
  });

  it('assigns an owner and a due date inline', async () => {
    renderRequirements();

    expect(await screen.findByText('Start here')).toBeVisible();
    expect(
      screen.getByText('Assign an owner below, then add supporting proof.'),
    ).toBeVisible();
    expect(
      screen.getByText('EU-AIA-ART-14-HUMAN-OVERSIGHT · Art. 14'),
    ).toBeVisible();
    expect(screen.getByText('Human Oversight')).toBeVisible();
    expect(
      screen.getByText('Operator console · Escalation workflow'),
    ).toBeVisible();
    expect(screen.getByText('Test the human override procedure')).toBeVisible();

    fireEvent.change(
      await screen.findByLabelText('Owner for Human oversight'),
      { target: { value: 'member-1' } },
    );
    await waitFor(() =>
      expect(mockedApi.updateProjectObligation).toHaveBeenCalledWith(
        'project-1',
        'req-1',
        expect.objectContaining({ ownerId: 'member-1' }),
      ),
    );

    await waitFor(() =>
      expect(
        screen.getByLabelText('Due date for Human oversight'),
      ).toBeEnabled(),
    );
    fireEvent.change(screen.getByLabelText('Due date for Human oversight'), {
      target: { value: '2026-12-01' },
    });
    await waitFor(() =>
      expect(mockedApi.updateProjectObligation).toHaveBeenCalledWith(
        'project-1',
        'req-1',
        expect.objectContaining({ dueAt: '2026-12-01' }),
      ),
    );
  });
  it('opens the changed requirement and keeps a successful upload when linking needs a retry', async () => {
    const [item] = await api.listProjectObligations('project-1');
    mockedApi.listProjectObligations.mockResolvedValue([
      item,
      {
        ...item,
        id: 'req-2',
        owner: { id: 'member-1', email: 'owner@example.com' },
        answers: [
          {
            key: 'transparency_triggers',
            question: 'Does the system interact with people?',
            answer: 'Chatbot',
          },
        ],
        obligation: {
          key: 'transparency-notice',
          title: 'Transparency notice for affected people',
        },
      },
    ]);
    mockedApi.saveProjectSection.mockResolvedValue({
      id: 'section-1',
    } as never);
    mockedApi.uploadArtifact.mockResolvedValue({ id: 'file-1' } as never);
    mockedApi.linkObligationEvidence
      .mockRejectedValueOnce(new Error('Network failed'))
      .mockImplementation(async () => {
        mockedApi.listObligationEvidence.mockResolvedValue([pendingFile]);
        return pendingFile;
      });

    renderRequirements('/projects/project-1/requirements#requirement-req-2');
    expect(await screen.findByText('Chatbot')).toBeVisible();
    expect(
      screen.getByText('Does the system interact with people?'),
    ).toBeVisible();
    expect(await screen.findByText(/notice shown to users/)).toBeVisible();
    expect(mockedApi.listObligationEvidence).toHaveBeenCalledWith(
      'project-1',
      'req-2',
    );
    expect(
      screen.getByRole('button', { name: 'Request requirement review' }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Attach evidence' }));
    const input = screen.getByLabelText('Evidence file');
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(input, new File(['test'], 'invalid.exe'));
    expect(
      screen.getByRole('button', { name: 'Upload and link' }),
    ).toBeDisabled();
    await user.upload(input, new File(['test'], 'oversight.txt'));
    const upload = screen.getByRole('button', { name: 'Upload and link' });
    expect(upload).toBeEnabled();
    await user.click(upload);
    await waitFor(() =>
      expect(mockedApi.linkObligationEvidence).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Retry link' }));
    expect(await screen.findByText('Evidence linked.')).toBeVisible();
    expect(mockedApi.saveProjectSection).toHaveBeenCalledWith('project-1', {
      name: 'system_overview',
      content: {},
      createIfMissing: true,
    });
    expect(mockedApi.uploadArtifact).toHaveBeenCalledTimes(1);
    expect(mockedApi.linkObligationEvidence).toHaveBeenCalledTimes(2);
    expect(mockedApi.linkObligationEvidence).toHaveBeenLastCalledWith(
      'project-1',
      'req-2',
      {
        artifactId: 'file-1',
        linkType: 'SUPPORTING',
      },
    );
    const request = screen.getByRole('button', {
      name: 'Request requirement review',
    });
    expect(request).toBeEnabled();
    fireEvent.click(request);
    await waitFor(() =>
      expect(mockedApi.updateProjectObligation).toHaveBeenCalledWith(
        'project-1',
        'req-2',
        expect.objectContaining({
          status: 'UNDER_REVIEW',
          approvalState: 'READY_FOR_REVIEW',
        }),
      ),
    );
    expect(
      screen.queryByRole('button', { name: 'Approve requirement' }),
    ).toBeNull();
  });

  it('suggests a relevant approved file, and waits for a deliberate link', async () => {
    mockedApi.getProject.mockResolvedValue({
      ...project(),
      sections: [
        {
          id: 'section-1',
          artifacts: [
            {
              ...pendingFile.artifact,
              id: 'old',
              originalName: 'expired-oversight.pdf',
              status: 'APPROVED',
              reviewedBy: { id: 'reviewer-1' },
              reviewedAt: '2025-01-01',
              expiresAt: '2025-06-01',
            },
            {
              ...pendingFile.artifact,
              originalName: 'human-oversight.pdf',
              status: 'APPROVED',
              reviewedBy: { id: 'reviewer-1' },
              reviewedAt: '2025-01-01',
            },
          ],
        },
      ],
    } as never);
    mockedApi.linkObligationEvidence.mockResolvedValue(pendingFile);
    renderRequirements();
    expect(await screen.findByText('human-oversight.pdf')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Attach evidence' }));
    expect(
      screen.getByRole('combobox', { name: /existing evidence/i }),
    ).toHaveValue('file-1');
    expect(mockedApi.linkObligationEvidence).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Link evidence' }));
    await waitFor(() =>
      expect(mockedApi.linkObligationEvidence).toHaveBeenCalledWith(
        'project-1',
        'req-1',
        { artifactId: 'file-1', linkType: 'SUPPORTING' },
      ),
    );
    expect(mockedApi.uploadArtifact).not.toHaveBeenCalled();
  });

  it('requires a separate decision on the evidence before the reviewer can approve the requirement', async () => {
    const [item] = await api.listProjectObligations('project-1');
    mockedApi.getProject.mockResolvedValue(project('REVIEWER'));
    mockedApi.listProjectObligations.mockResolvedValue([
      { ...item, approvalState: 'READY_FOR_REVIEW' },
    ]);
    mockedApi.listObligationEvidence.mockResolvedValue([pendingFile]);
    mockedApi.reviewArtifact.mockImplementation(async () => {
      mockedApi.listObligationEvidence.mockResolvedValue([
        {
          ...pendingFile,
          artifact: {
            ...pendingFile.artifact!,
            status: 'APPROVED',
            reviewedById: 'reviewer-1',
            reviewedAt: '2026-03-01',
          },
        },
      ]);
      return {} as never;
    });
    renderRequirements();
    const approve = await screen.findByRole('button', {
      name: 'Approve requirement',
    });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve evidence' }));
    await waitFor(() => expect(approve).toBeEnabled());
    expect(mockedApi.updateProjectObligation).not.toHaveBeenCalled();
    fireEvent.click(approve);
    await waitFor(() =>
      expect(mockedApi.updateProjectObligation).toHaveBeenCalledWith(
        'project-1',
        'req-1',
        expect.objectContaining({
          status: 'COMPLETE',
          approvalState: 'APPROVED',
        }),
      ),
    );
  });

  it('keeps company members without a project role read-only', async () => {
    mockedApi.getProject.mockResolvedValue(project('MEMBER'));
    mockedApi.listObligationEvidence.mockResolvedValue([pendingFile]);
    renderRequirements();
    expect(await screen.findByText('oversight.txt')).toBeVisible();
    expect(
      screen.getByLabelText('Priority for Human oversight'),
    ).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Remove link' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Approve evidence' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Request requirement review' }),
    ).toBeNull();
  });
});
