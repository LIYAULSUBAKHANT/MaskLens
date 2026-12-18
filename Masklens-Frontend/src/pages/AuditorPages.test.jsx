import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessHistoryPage, ComplianceReportsPage } from './AuditorPages';

const mockVerifyChain = vi.fn();
const mockListEvents = vi.fn();
const mockSetReports = vi.fn();
const mockShowToast = vi.fn();

vi.mock('../context/AppStateContext', () => ({
  useAppState: () => ({
    reports: [
      {
        id: 'RPT-1',
        title: 'Existing Report',
        period: 'Nov 2026',
        generated: 'Yesterday',
        status: 'Ready',
        size: 'JSON Snapshot',
      },
    ],
    setReports: (...args) => mockSetReports(...args),
  }),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({
    showToast: (...args) => mockShowToast(...args),
  }),
}));

vi.mock('../services/api', () => ({
  auditApi: {
    verifyChain: (...args) => mockVerifyChain(...args),
    listEvents: (...args) => mockListEvents(...args),
  },
  extractApiError: (err, fallback) => ({
    message: err?.message || fallback,
  }),
}));

describe('ComplianceReportsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('generates a verified attestation snapshot and updates report fields', async () => {
    mockVerifyChain.mockResolvedValue({ status: 'VALID', totalEvents: 580 });

    render(
      <MemoryRouter>
        <ComplianceReportsPage />
      </MemoryRouter>
    );

    const textboxes = screen.getAllByRole('textbox');
    fireEvent.change(textboxes[0], { target: { value: 'Q4 RBI Attestation' } });
    const periodInput = screen.queryByDisplayValue('Dec 2026');
    if (periodInput) {
      fireEvent.change(periodInput, { target: { value: 'Q4 2026' } });
    } else if (textboxes[1]) {
      fireEvent.change(textboxes[1], { target: { value: 'Q4 2026' } });
    }

    fireEvent.click(screen.getByRole('button', { name: /Generate|Verify/i }));

    await waitFor(() => {
      expect(mockVerifyChain).toHaveBeenCalledTimes(1);
      expect(mockSetReports).toHaveBeenCalledTimes(1);
      expect(mockShowToast).toHaveBeenCalled();
    });
  });

  it('surfaces error toast when audit verification fails', async () => {
    mockVerifyChain.mockRejectedValue(new Error('Verification service down'));

    render(
      <MemoryRouter>
        <ComplianceReportsPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Generate|Verify/i }));

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledWith('Verification service down', { type: 'error' });
    });
  });
});

describe('AccessHistoryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads and filters audit events including events without resourceId', async () => {
    mockListEvents.mockResolvedValue({
      data: [
        {
          id: 'ev-1',
          eventType: 'QUERY',
          action: 'SELECT',
          outcome: 'ALLOWED',
          resourceId: 'customers',
          createdAt: '2026-12-18T10:00:00.000Z',
        },
        {
          id: 'ev-2',
          eventType: 'AUTH',
          action: 'LOGIN',
          outcome: 'ALLOWED',
          resourceId: null,
          createdAt: '2026-12-18T11:00:00.000Z',
        },
      ],
    });

    render(
      <MemoryRouter>
        <AccessHistoryPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/SELECT/i)).toBeInTheDocument();
    const search = screen.getByRole('textbox');
    fireEvent.change(search, { target: { value: 'LOGIN' } });
    expect(screen.getByText(/LOGIN/i)).toBeInTheDocument();
  });
});
