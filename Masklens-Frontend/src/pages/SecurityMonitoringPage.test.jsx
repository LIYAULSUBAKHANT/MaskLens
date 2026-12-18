import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SecurityMonitoringPage from './SecurityMonitoringPage';

const mockListEvents = vi.fn();
const mockVerifyChain = vi.fn();
const mockListRequests = vi.fn();

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      username: 'admin',
      permissions: ['AUDIT_VIEW', 'AUDIT_VERIFY', 'POLICY_VIEW'],
      roles: ['ADMIN'],
      isAdmin: true,
    },
  }),
}));

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    auditApi: {
      ...actual.auditApi,
      listEvents: (...args) => mockListEvents(...args),
      verifyChain: (...args) => mockVerifyChain(...args),
    },
    accessRequestApi: {
      ...actual.accessRequestApi,
      list: (...args) => mockListRequests(...args),
    },
  };
});

describe('SecurityMonitoringPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyChain.mockResolvedValue({ status: 'VALID', totalEvents: 580 });
    mockListRequests.mockResolvedValue([]);
  });

  it('deduplicates audit events that match both INFERENCE_PROTECTION and REJECTED filters', async () => {
    mockListEvents.mockImplementation(async (params) => {
      const shared = {
        id: 496,
        chainSeq: 496,
        eventType: 'INFERENCE_PROTECTION',
        action: 'INFERENCE_REJECTED',
        reasonCode: 'RESTRICTED_WHERE_COLUMN',
        outcome: 'REJECTED',
        createdAt: '2026-12-18T10:00:00.000Z',
      };
      if (params?.eventType === 'INFERENCE_PROTECTION') {
        return { data: [shared] };
      }
      return {
        data: [
          shared,
          {
            id: 501,
            chainSeq: 501,
            eventType: 'QUERY',
            action: 'QUERY_REJECTED',
            reasonCode: 'POLICY_DENY',
            outcome: 'REJECTED',
            createdAt: '2026-12-18T11:00:00.000Z',
          },
        ],
      };
    });

    render(
      <MemoryRouter>
        <SecurityMonitoringPage />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText('#496')).toBeTruthy());
    expect(screen.getAllByText('#496')).toHaveLength(1);
    expect(screen.getAllByText('#501')).toHaveLength(1);

    const invBtns = await screen.findAllByRole('button', { name: /Investigate/i });
    if (invBtns[0]) {
      fireEvent.click(invBtns[0]);
      const closeBtns = await screen.findAllByRole('button', { name: /^Close$/i });
      if (closeBtns[0]) fireEvent.click(closeBtns[0]);
    }
  });

  it('surfaces error message when security telemetry fails to load', async () => {
    mockListEvents.mockRejectedValue(new Error('Audit telemetry unavailable'));

    render(
      <MemoryRouter>
        <SecurityMonitoringPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Audit telemetry unavailable/i)).toBeInTheDocument();
  });
});
