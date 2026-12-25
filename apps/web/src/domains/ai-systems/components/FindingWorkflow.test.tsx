import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FindingWorkflow } from './FindingWorkflow';
import { updateProjectFinding } from '../api';
import { MemoryRouter } from 'react-router-dom';
vi.mock('@/app/providers/AuthContext', () => ({
  useAuth: () => ({ activeCompanyId: 'company' }),
}));
vi.mock('../api', () => ({
  listObligationEvidence: vi.fn().mockResolvedValue([{
    id: 'proof', linkType: 'SUPPORTING',
    artifact: { id: 'file', originalName: 'proof.txt', status: 'APPROVED', reviewedById: 'reviewer', reviewedAt: '2026-02-02' },
  }]),
  updateProjectFinding: vi.fn().mockResolvedValue({}),
  createRemediationAction: vi.fn(),
  updateRemediationAction: vi.fn(),
}));
const finding = {
  id: 'finding',
  source: 'MANUAL_REVIEW',
  severity: 'HIGH',
  status: 'READY_FOR_REVIEW',
  description: 'Gap',
  resolutionSummary: 'Controls fixed',
  obligationId: 'req',
  actions: [{id: 'fix', title: 'Update the controls', status: 'COMPLETED', closureEvidenceId: 'proof'}],
};
function show(canEdit = true, canReview = true) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter><FindingWorkflow
        projectId="project"
        finding={finding}
        canEdit={canEdit}
        canReview={canReview}
        refresh={async () => {}}
      /></MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => vi.clearAllMocks());
describe('Finding workflow', () => {
  it('hides mutation controls from ordinary members', () => {
    show(false, false);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Reviewer’s decision')).not.toBeInTheDocument();
  });
  it('hides reviewer decisions from owners', () => {
    show(true, false);
    expect(screen.getByText('Waiting for a reviewer’s decision.')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Mark as fixed' }),
    ).not.toBeInTheDocument();
  });
  it('requires a decision and sends it with the resolution summary', async () => {
    show();
    expect(await screen.findByText('proof.txt')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Mark as fixed' }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reviewer’s decision'), {
      target: { value: 'Evidence verified' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as fixed' }));
    await waitFor(() =>
      expect(updateProjectFinding).toHaveBeenCalledWith('project', 'finding', {
        status: 'RESOLVED',
        resolutionSummary: 'Controls fixed',
        reviewerDecision: 'Evidence verified',
      }),
    );
  });
});
