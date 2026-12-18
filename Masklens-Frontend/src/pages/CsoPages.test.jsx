import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ComplaintsPage } from './CsoPages';

const mockSetComplaints = vi.fn();
const mockShowToast = vi.fn();

vi.mock('../context/AppStateContext', () => ({
  useAppState: () => ({
    complaints: [
      {
        id: 'CMP-4821',
        customer: 'Raj Kumar',
        customerId: 'CUS-100',
        subject: 'Statement delay',
        status: 'Open',
        created: 'Today',
        notes: [{ who: 'Support Operator', time: 'Today', text: 'Initial triage.' }],
      },
    ],
    setComplaints: (...args) => mockSetComplaints(...args),
  }),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({
    showToast: (...args) => mockShowToast(...args),
  }),
}));

describe('ComplaintsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('adds an internal service note and logs a new complaint via modal', () => {
    render(
      <MemoryRouter>
        <ComplaintsPage />
      </MemoryRouter>
    );

    const noteInput = screen.getByPlaceholderText('Add internal service note...');
    fireEvent.change(noteInput, { target: { value: 'Customer contacted.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(mockSetComplaints).toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'New complaint' }));
    const custInput = screen.getByLabelText('Customer');
    const subjInput = screen.getByLabelText('Subject');
    fireEvent.change(custInput, { target: { value: 'Anita Rao' } });
    fireEvent.change(subjInput, { target: { value: 'Card mask question' } });
    fireEvent.click(screen.getByRole('button', { name: /Log complaint|Create|Submit/i }));
    expect(mockSetComplaints).toHaveBeenCalledTimes(2);
  });

  it('closes new complaint modal on Cancel', () => {
    render(
      <MemoryRouter>
        <ComplaintsPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'New complaint' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Subject')).not.toBeInTheDocument();
  });
});
