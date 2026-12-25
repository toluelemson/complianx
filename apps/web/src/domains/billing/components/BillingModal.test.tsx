import { describe, expect, it, beforeEach, vi, type Mock } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BillingModal from './BillingModal';
import { MemoryRouter } from 'react-router-dom';
import api from '@/platform/api/client';

const authState = vi.hoisted(() => ({ role: 'ADMIN' }));

vi.mock('@/app/providers/AuthContext', () => ({
  useAuth: () => ({
    activeCompanyId: 'company-1',
    user: {
      companies: [{ companyId: 'company-1', role: authState.role }],
    },
  }),
}));

vi.mock('@/platform/api/client', () => {
  return {
    __esModule: true,
    default: {
      get: vi.fn(),
      post: vi.fn(),
    },
  };
});

function renderModal() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter><BillingModal isOpen onClose={() => {}} /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('BillingModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = 'ADMIN';
    (api.get as unknown as Mock).mockImplementation((path: string) => {
      if (path === '/billing/plan') {
        return Promise.resolve({
          data: { plan: 'FREE', limits: { docs: 10, trust: 5 } },
        });
      }
      if (path === '/billing/usage') {
        return Promise.resolve({
          data: { month: '2025-11', docsGenerated: 2, trustAnalyses: 1 },
        });
      }
      return Promise.reject(new Error('unknown path'));
    });
    (api.post as unknown as Mock).mockResolvedValue({ data: { url: null } });
  });

  it('shows plan, usage and allows upgrading', async () => {
    renderModal();

    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/billing/plan'));

    expect(await screen.findByText('FREE')).toBeInTheDocument();
    expect(await screen.findByText('2')).toBeInTheDocument();

    const upgradeButton = screen.getByRole('button', {
      name: /Upgrade to Pro/i,
    });
    fireEvent.click(upgradeButton);

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/billing/checkout', {
        plan: 'PRO',
      }),
    );
  });

  it('renders portal button for paid plans', async () => {
    (api.get as unknown as Mock).mockImplementation((path: string) => {
      if (path === '/billing/plan') {
        return Promise.resolve({
          data: { plan: 'PRO', limits: { docs: 999, trust: 999 } },
        });
      }
      if (path === '/billing/usage') {
        return Promise.resolve({
          data: { month: '2025-11', docsGenerated: 8, trustAnalyses: 2 },
        });
      }
      return Promise.reject(new Error('unknown path'));
    });
    renderModal();

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Manage subscription/i }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole('button', { name: /Manage subscription/i }),
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/billing/portal'),
    );
  });

  it('shows plan details but hides billing changes from ordinary members', async () => {
    authState.role = 'USER';
    renderModal();

    expect(await screen.findByText('FREE')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Only a company administrator can change the plan or payment settings.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Upgrade to Pro/i }),
    ).not.toBeInTheDocument();
  });
});
