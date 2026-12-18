import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SecurityMonitoringPage from './SecurityMonitoringPage';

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
      listEvents: vi.fn(async (params) => {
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
      }),
      verifyChain: vi.fn(async () => ({ status: 'VALID', totalEvents: 580 })),
    },
    accessRequestApi: {
      ...actual.accessRequestApi,
      list: vi.fn(async () => []),
    },
  };
});

describe('SecurityMonitoringPage', () => {
  it('deduplicates audit events that match both INFERENCE_PROTECTION and REJECTED filters', async () => {
    render(
      <MemoryRouter>
        <SecurityMonitoringPage />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText('#496')).toBeTruthy());
    expect(screen.getAllByText('#496')).toHaveLength(1);
    expect(screen.getAllByText('#501')).toHaveLength(1);
  });
});
