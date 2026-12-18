import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TellerLookupPage from './TellerLookupPage';

const mockShowToast = vi.fn();
const mockQueryExecute = vi.fn();
const mockListResults = vi.fn();

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

vi.mock('../services/api', () => ({
  classificationApi: {
    listResults: (...args) => mockListResults(...args),
  },
  queryApi: {
    execute: (...args) => mockQueryExecute(...args),
  },
  accessRequestApi: {
    create: vi.fn(),
  },
  extractApiError: (err, fallback) => ({
    code: err?.code || 'REQUEST_FAILED',
    message: err?.message || fallback,
  }),
}));

describe('TellerLookupPage (Support Customer Lookup)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListResults.mockResolvedValue([
      {
        tableName: 'customers',
        columnName: 'cust_nm',
        currentClassification: 'PUBLIC',
        reviewStatus: 'APPROVED',
        isQuarantined: false,
      },
      {
        tableName: 'customers',
        columnName: 'mob_no',
        currentClassification: 'PII_HIGH',
        reviewStatus: 'APPROVED',
        isQuarantined: false,
      },
      {
        tableName: 'customers',
        columnName: 'emailid',
        currentClassification: 'PII_HIGH',
        reviewStatus: 'PENDING_REVIEW',
        isQuarantined: true,
      },
    ]);
  });

  it('starts empty without fetching customer records automatically and validates minimum 2 characters', async () => {
    render(
      <MemoryRouter>
        <TellerLookupPage />
      </MemoryRouter>
    );

    expect(
      screen.getAllByText('Search for a customer to view authorized records.').length
    ).toBeGreaterThan(0);
    expect(mockQueryExecute).not.toHaveBeenCalled();

    const input = screen.getByPlaceholderText(/Search customer by name/i);
    fireEvent.change(input, { target: { value: 'A' } });
    fireEvent.submit(input.closest('form'));

    expect(
      await screen.findByText(/Enter at least 2 characters to search customers/i)
    ).toBeInTheDocument();
    expect(mockQueryExecute).not.toHaveBeenCalled();
  });

  it('displays Request temporary ALLOW only for approved MASK-policy columns after search', async () => {
    mockQueryExecute.mockResolvedValueOnce({
      rows: [
        {
          cust_nm: 'Sukhwinder Gill',
          mob_no: 'XXXXXX1099',
        },
      ],
      explainMyMask: [
        {
          columnName: 'cust_nm',
          decision: 'ALLOW',
          reasonCode: 'ACTIVE_ALLOW_POLICY',
        },
        {
          columnName: 'mob_no',
          decision: 'MASK',
          reasonCode: 'ACTIVE_MASK_POLICY',
        },
      ],
    });

    render(
      <MemoryRouter>
        <TellerLookupPage />
      </MemoryRouter>
    );

    const input = screen.getByPlaceholderText(/Search customer by name/i);
    fireEvent.change(input, { target: { value: 'Gill' } });
    fireEvent.submit(input.closest('form'));

    await waitFor(() => expect(mockQueryExecute).toHaveBeenCalledTimes(1));

    expect((await screen.findAllByText('XXXXXX1099')).length).toBeGreaterThanOrEqual(2);
    const requestButtons = screen.getAllByRole('button', { name: /Request temporary ALLOW/i });
    expect(requestButtons).toHaveLength(1);
    expect(screen.getByText('Authorized')).toBeInTheDocument();
  });
});
