import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NewProjectModal } from './NewProjectModal';
import { MemoryRouter } from 'react-router-dom';

describe('NewProjectModal', () => {
  it('collects system details and submits the profile to the assessment', async () => {
    const onSubmit = vi.fn();

    render(<MemoryRouter><NewProjectModal isOpen onClose={vi.fn()} onSubmit={onSubmit} /></MemoryRouter>);

    expect(screen.getByText('Required')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Intended use'), { target: { value: 'Review loans' } });
    fireEvent.change(screen.getByLabelText('People affected'), { target: { value: 'Applicants' } });

    fireEvent.change(screen.getByRole('textbox', { name: /system name/i }), {
      target: { value: 'Harbor Assist' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Continue to EU AI Act questions' }),
    );

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Harbor Assist', intendedUse: 'Review loans', affectedPersons: 'Applicants' }),
        true,
      ),
    );
  });
});
