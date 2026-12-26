import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { trackMarketingEvent } from '@/platform/analytics/marketing';
import { PricingSection } from './PricingSection';

vi.mock('@/platform/analytics/marketing', () => ({
  trackMarketingEvent: vi.fn(),
}));

describe('Pricing', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('shows the prices and features together and routes access requests to intake', () => {
    vi.stubEnv('VITE_SIGNUP_MODE', 'invite_only');
    render(
      <MemoryRouter>
        <PricingSection standalone />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: 'Pricing', level: 1 }),
    ).toBeVisible();
    expect(screen.getByText('Evidence and version history')).toBeVisible();
    const pro = screen.getByRole('article', { name: 'Pro workspace' });
    expect(pro).toHaveTextContent('€149');
    expect(pro).toHaveTextContent('€1,490 per year');
    expect(
      screen.getByRole('link', { name: 'Request Pro access' }),
    ).toHaveAttribute(
      'href',
      '/submit-system?source=pricing_professional&package=professional',
    );
    expect(
      screen.getByRole('link', { name: 'Request assisted setup' }),
    ).toHaveAttribute(
      'href',
      '/submit-system?source=done_for_you&package=enterprise',
    );
    expect(
      screen.getByRole('link', { name: 'Discuss your workflow' }),
    ).toHaveAttribute('target', '_blank');
  });

  it('compares the scope and responsibilities for all four plans', () => {
    render(
      <MemoryRouter>
        <PricingSection />
      </MemoryRouter>,
    );
    const compare = screen.getByText('Compare plans');
    fireEvent.click(compare);
    const table = screen.getByRole('table', {
      name: 'Pricing and responsibilities by plan',
    });
    expect(table).toHaveTextContent('One AI system');
    expect(table).toHaveTextContent('We prepare the package together.');
    expect(table).toHaveTextContent('Multiple workspaces');
    fireEvent.click(compare);
    expect(table).not.toBeVisible();
  });

  it('offers direct Pro signup when registration is open and tracks the selection', () => {
    vi.stubEnv('VITE_SIGNUP_MODE', 'open');
    render(
      <MemoryRouter>
        <PricingSection />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: 'Pricing', level: 2 }),
    ).toBeVisible();
    const signup = screen.getByRole('link', { name: 'Start Pro workspace' });
    expect(signup).toHaveAttribute('href', '/signup?plan=pro');
    fireEvent.click(signup);
    expect(trackMarketingEvent).toHaveBeenCalledWith(
      'marketing_submit_cta_clicked',
      {
        package_interest: 'professional',
        source: 'pricing_professional',
      },
    );
  });
});
