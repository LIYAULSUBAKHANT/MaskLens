import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import QueryWorkspacePage from './QueryWorkspacePage';

const mockExecute = vi.fn();
const mockValidate = vi.fn();

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      id: 'u-1',
      username: 'analyst_test',
      roleNames: ['ANALYST'],
      permissions: ['QUERY_EXECUTE', 'QUERY_VALIDATE'],
    },
  }),
}));

vi.mock('../context/AppStateContext', () => ({
  useAppState: () => ({
    queryHistory: [],
    setQueryHistory: vi.fn(),
    savedQueries: [],
    setSavedQueries: vi.fn(),
  }),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({
    showToast: vi.fn(),
  }),
}));

vi.mock('../services/api', () => ({
  accessRequestApi: {
    create: vi.fn(),
  },
  classificationApi: {
    list: vi.fn().mockResolvedValue({ data: [] }),
  },
  databaseApi: {
    listConnections: vi.fn().mockResolvedValue({
      connections: [{ connectionId: 'saffron_bank', databaseType: 'sqlite' }],
    }),
    getCapabilities: vi.fn().mockResolvedValue({
      parserDialect: 'SQLite',
      parameterStyle: 'QUESTION_MARK',
      defaultSchema: 'main',
    }),
  },
  policyApi: {
    list: vi.fn().mockResolvedValue({ policies: [] }),
  },
  queryApi: {
    execute: (...args) => mockExecute(...args),
    validate: (...args) => mockValidate(...args),
  },
  extractApiError: (err, fallback) => ({
    code: err?.response?.data?.code || 'ERROR',
    message: err?.response?.data?.message || err?.message || fallback,
  }),
  formatEngineLabel: (engine) => String(engine || 'SQLite'),
}));

describe('QueryWorkspacePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('executes query via Ctrl+Enter and surfaces gateway errors cleanly', async () => {
    mockExecute.mockRejectedValueOnce({
      response: {
        data: {
          code: 'POLICY_DENIED',
          message: 'Column access denied by active policy.',
        },
      },
    });

    render(
      <MemoryRouter>
        <QueryWorkspacePage />
      </MemoryRouter>
    );

    const editor = await screen.findByLabelText('SQL query editor');
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true });

    await waitFor(() => {
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/Column access denied by active policy/i)).toBeInTheDocument();
  });
});
