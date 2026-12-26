import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvidenceGrid } from './EvidenceGrid';

function getTile(name: string) {
  const grid = screen.getByRole('group', { name: 'Example records' });
  return within(grid).getByRole('button', { name: new RegExp(name) });
}

describe('Loan approval evidence', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('highlights each section and links to the correct page of the sample review', () => {
    render(<EvidenceGrid />);
    const viewer = screen.getByRole('region', {
      name: 'Loan approval PDF preview',
    });
    const pdf = screen.getByRole('link', { name: /Open PDF/ });
    for (const [section, page] of [
      ['System profile', 1],
      ['Risk assessment', 1],
      ['Human oversight', 1],
      ['Risk controls', 2],
      ['Technical documentation', 2],
      ['Approval', 2],
    ] as const) {
      fireEvent.click(getTile(section));
      expect(
        within(viewer).getByRole('button', { pressed: true }),
      ).toHaveAccessibleName('Show ' + section + ' in the review');
      expect(pdf).toHaveAttribute(
        'href',
        '/examples/loan-approval-review.pdf#page=' + page,
      );
    }
  });

  it('updates the selected tile and note from the document and navigation arrows', () => {
    render(<EvidenceGrid />);
    const previous = screen.getByRole('button', { name: 'Previous section' });
    const next = screen.getByRole('button', { name: 'Next section' });
    fireEvent.click(
      screen.getByRole('button', { name: 'Show Approval in the review' }),
    );
    expect(next).toBeDisabled();
    expect(getTile('Approval')).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('heading', { name: 'Prepare for sign-off' }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole('button', { name: 'Show System profile in the review' }),
    );
    expect(previous).toBeDisabled();
    fireEvent.click(next);
    expect(
      screen.getByRole('heading', { name: 'Potentially high risk' }),
    ).toBeVisible();
    fireEvent.click(previous);
    expect(getTile('System profile')).toHaveAttribute('aria-pressed', 'true');
  });

  it('centers a section on repeat selections and jumps instantly with reduced motion', () => {
    render(<EvidenceGrid />);
    const viewer = screen.getByRole('region', {
      name: 'Loan approval PDF preview',
    });
    const section = within(viewer).getByRole('button', {
      name: 'Show Risk controls in the review',
    });
    const scrollTo = vi.fn();
    Object.defineProperty(viewer, 'scrollTo', { value: scrollTo });
    Object.defineProperty(viewer, 'clientHeight', { value: 400 });
    vi.spyOn(viewer, 'getBoundingClientRect').mockReturnValue({
      top: 60,
    } as DOMRect);
    vi.spyOn(section, 'getBoundingClientRect').mockReturnValue({
      top: 780,
      height: 160,
    } as DOMRect);
    const tile = getTile('Risk controls');
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    fireEvent.click(tile);
    fireEvent.click(tile);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 600, behavior: 'smooth' });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    fireEvent.click(tile);
    expect(viewer.scrollTop).toBe(600);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('shows the review procedure and the missing evidence instructions in context', () => {
    render(<EvidenceGrid />);
    expect(getTile('Human oversight')).toHaveAttribute('aria-pressed', 'true');
    const pdf = screen.getByRole('link', { name: /Review procedure.pdf/ });
    expect(pdf).toHaveAttribute('href', '/examples/review-procedure.pdf');
    expect(pdf).toHaveAttribute('target', '_blank');
    expect(
      screen.getByText(/Confirm who can override the score/),
    ).toBeVisible();
    fireEvent.click(getTile('Risk controls'));
    expect(
      screen.getByRole('heading', { name: 'Add a validation report' }),
    ).toBeVisible();
    expect(
      screen.getByText(/incorrectly declined eligible applicants/),
    ).toBeVisible();
    expect(
      screen.queryByRole('link', { name: /Review procedure.pdf/ }),
    ).toBeNull();
  });
});
