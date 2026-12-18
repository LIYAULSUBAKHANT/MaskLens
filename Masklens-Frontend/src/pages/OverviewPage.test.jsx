import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OverviewPage from './OverviewPage';

const mockGetHealth = vi.fn();
const mockListRequests = vi.fn();
const mockGetLatestCls = vi.fn();
const mockListPolicies = vi.fn();
const mockSentinelHealth = vi.fn();
const mockListDrafts = vi.fn();
const mockVerifyChain = vi.fn();
const mockListEvents = vi.fn();

let mockUser = {
  id: 'u-admin',
  username: 'admin',
  roles: ['ADMIN'],
  permissions: ['POLICY_VIEW', 'AUDIT_VIEW', 'AUDIT_VERIFY', 'QUERY_EXECUTE'],
};
let mockRoleId = 'ADMIN';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: mockUser,
    roleId: mockRoleId,
  }),
}));

vi.mock('../services/api', () => ({
  databaseApi: { getHealth: (...args) => mockGetHealth(...args) },
  accessRequestApi: { list: (...args) => mockListRequests(...args) },
  classificationApi: { getLatest: (...args) => mockGetLatestCls(...args) },
  policyApi: { listPolicies: (...args) => mockListPolicies(...args) },
  sentinelApi: {
    getHealth: (...args) => mockSentinelHealth(...args),
    listDrafts: (...args) => mockListDrafts(...args),
  },
  auditApi: {
    verifyChain: (...args) => mockVerifyChain(...args),
    listEvents: (...args) => mockListEvents(...args),
  },
}));

describe('OverviewPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetHealth.mockResolvedValue({ status: 'HEALTHY', database: { readOnly: true } });
    mockListRequests.mockResolvedValue([{ id: 'req-1', status: 'PENDING' }]);
    mockGetLatestCls.mockResolvedValue({ summary: { totalColumns: 42 } });
    mockListPolicies.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    mockListDrafts.mockResolvedValue([
      { id: 'd-1', status: 'PENDING_APPROVAL' },
      { id: 'd-2', status: 'APPROVED' },
    ]);
    mockVerifyChain.mockResolvedValue({ valid: true, totalEvents: 120 });
    mockListEvents.mockResolvedValue({
      data: [{ id: 1, eventType: 'QUERY_EXECUTED', action: 'SELECT', status: 'ALLOWED' }],
    });
  });

  it('loads and displays live governance telemetry across subsystems', async () => {
    mockSentinelHealth.mockResolvedValue({ available: true, model: 'qwen3.5:4b' });

    render(
      <MemoryRouter>
        <OverviewPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockGetHealth).toHaveBeenCalledTimes(1);
      expect(mockListRequests).toHaveBeenCalledTimes(1);
      expect(mockGetLatestCls).toHaveBeenCalledTimes(1);
      expect(mockListPolicies).toHaveBeenCalledTimes(1);
      expect(mockSentinelHealth).toHaveBeenCalledTimes(1);
      expect(mockListDrafts).toHaveBeenCalledTimes(1);
      expect(mockVerifyChain).toHaveBeenCalledTimes(1);
      expect(mockListEvents).toHaveBeenCalledTimes(1);
    });
    expect(screen.getAllByText(/2/).length).toBeGreaterThan(0);
  });

  it('handles unavailable SentinelAI health gracefully', async () => {
    mockSentinelHealth.mockRejectedValue(new Error('Ollama offline'));

    render(
      <MemoryRouter>
        <OverviewPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockSentinelHealth).toHaveBeenCalledTimes(1);
    });
  });

  it('handles null and empty API payloads safely across dashboard cards', async () => {
    mockGetHealth.mockResolvedValue({ status: 'DEGRADED', database: { readOnly: false } });
    mockListRequests.mockResolvedValue(null);
    mockGetLatestCls.mockResolvedValue(null);
    mockListPolicies.mockResolvedValue(null);
    mockListDrafts.mockResolvedValue(null);
    mockVerifyChain.mockResolvedValue({ valid: false, totalEvents: 0 });
    mockListEvents.mockResolvedValue(null);
    mockSentinelHealth.mockResolvedValue({ available: false });

    render(
      <MemoryRouter>
        <OverviewPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockListEvents).toHaveBeenCalledTimes(1);
      expect(mockListRequests).toHaveBeenCalledTimes(1);
      expect(mockListPolicies).toHaveBeenCalledTimes(1);
      expect(mockListDrafts).toHaveBeenCalledTimes(1);
    });
  });

  it('skips privileged telemetry calls for low-privilege SUPPORT role', async () => {
    mockUser = {
      id: 'u-support',
      username: 'support',
      roles: ['SUPPORT'],
      permissions: [],
    };
    mockRoleId = 'SUPPORT';

    render(
      <MemoryRouter>
        <OverviewPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockGetHealth).toHaveBeenCalledTimes(1);
      expect(mockListRequests).toHaveBeenCalledTimes(1);
    });
    expect(mockListPolicies).not.toHaveBeenCalled();
    expect(mockVerifyChain).not.toHaveBeenCalled();

    mockUser = {
      id: 'u-admin',
      username: 'admin',
      roles: ['ADMIN'],
      permissions: ['POLICY_VIEW', 'AUDIT_VIEW', 'AUDIT_VERIFY', 'QUERY_EXECUTE'],
    };
    mockRoleId = 'ADMIN';
  });
});
