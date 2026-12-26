import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadinessRecord } from './ReadinessRecord';

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('Readiness record', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('pauses and resumes the current stage, then loops automatically', () => {
    render(<ReadinessRecord />);
    expect(screen.getByText('Potentially high risk')).toBeVisible();
    advance(1000);
    fireEvent.click(screen.getByRole('button', { name: 'Pause example' }));
    advance(5000);
    expect(screen.getByText('Potentially high risk')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Play example' }));
    advance(1600);
    expect(screen.getByText('Evidence linked')).toBeVisible();
    advance(2600);
    expect(screen.getByText('Ready for review')).toBeVisible();
    advance(2600);
    expect(screen.getByText('Potentially high risk')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pause example' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /replay/i })).toBeNull();
    advance(2600);
    expect(screen.getByText('Evidence linked')).toBeVisible();
  });

  it('lets visitors choose a stage without advancing it automatically', () => {
    render(<ReadinessRecord />);
    fireEvent.click(screen.getByRole('button', { name: 'Comply' }));
    advance(10000);
    expect(screen.getByRole('button', { name: 'Comply' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Review procedure.pdf')).toBeVisible();
  });

  it('starts on the finished record with manual controls when motion is reduced', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<ReadinessRecord />);
    expect(screen.getByText('Ready for review')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pause example' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Assess' }));
    advance(10000);
    expect(screen.getByText('Potentially high risk')).toBeVisible();
  });
});
