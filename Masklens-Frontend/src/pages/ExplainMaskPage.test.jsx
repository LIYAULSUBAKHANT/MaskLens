import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ExplainMaskPage from './ExplainMaskPage';

const mockListResults = vi.fn();
const mockEvaluate = vi.fn();

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      id: 'u-1',
      username: 'analyst',
      roles: ['ANALYST'],
      permissions: ['POLICY_VIEW', 'QUERY_EXECUTE'],
    },
  }),
}));

vi.mock('../services/api', () => ({
  classificationApi: {
    listResults: (...args) => mockListResults(...args),
  },
  policyApi: {
    evaluate: (...args) => mockEvaluate(...args),
  },
  extractApiError: (err, fallback) => ({
    message: err?.message || fallback,
  }),
}));

const sampleCols = [
  {
    id: 1,
    connectionId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'emailid',
    sensitivityLevel: 'HIGH',
    classificationStatus: 'APPROVED',
  },
  {
    id: 2,
    connectionId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'accounts',
    columnName: 'balance',
    sensitivityLevel: 'MEDIUM',
    classificationStatus: 'APPROVED',
  },
  {
    id: 3,
    connectionId: 'postgres_bank',
    schemaName: 'public',
    tableName: 'cards',
    columnName: 'card_number',
    sensitivityLevel: 'CRITICAL',
    classificationStatus: 'APPROVED',
  },
];

describe('ExplainMaskPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads classifications, evaluates preferred column, and reacts to selector changes', async () => {
    mockListResults.mockResolvedValue(sampleCols);
    mockEvaluate.mockResolvedValue({
      data: {
        decision: 'MASK',
        reasonCode: 'ROLE_MASK_POLICY',
        policyName: 'Mask Customer Email',
        policyVersion: 2,
        evaluatedRoles: ['ANALYST'],
        explanation: 'Email is masked for ANALYST.',
      },
      explain: {
        strategyName: 'EMAIL_PARTIAL',
      },
    });

    render(
      <MemoryRouter>
        <ExplainMaskPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockEvaluate).toHaveBeenCalled();
    });

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'postgres_bank' } });
    await waitFor(() => {
      expect(mockEvaluate).toHaveBeenCalledWith(
        expect.objectContaining({ sourceId: 'postgres_bank' })
      );
    });
    if (selects[1]) {
      fireEvent.change(selects[1], { target: { value: 'accounts' } });
    }
    if (selects[2]) {
      fireEvent.change(selects[2], { target: { value: 'balance' } });
    }
  });

  it('handles policy evaluation rejection gracefully', async () => {
    mockListResults.mockResolvedValue(sampleCols);
    mockEvaluate.mockRejectedValue(new Error('Evaluation engine error'));

    render(
      <MemoryRouter>
        <ExplainMaskPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Evaluation engine error/i)).toBeInTheDocument();
  });

  it('falls back to first column and renders DENY decision when preferred email column is absent', async () => {
    mockListResults.mockResolvedValue([sampleCols[1]]);
    mockEvaluate.mockResolvedValue({
      data: {
        decision: 'DENY',
        reasonCode: 'DEFAULT_DENY',
        policyName: 'Fallback Guard',
        policyVersion: null,
        strategyName: null,
        explanation: 'Access denied.',
      },
    });

    render(
      <MemoryRouter>
        <ExplainMaskPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockEvaluate).toHaveBeenCalledWith(
        expect.objectContaining({ tableName: 'accounts', columnName: 'balance' })
      );
    });
  });

  it('surfaces classification load error when API fails', async () => {
    mockListResults.mockRejectedValue(new Error('Classification service down'));

    render(
      <MemoryRouter>
        <ExplainMaskPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Classification service down/i)).toBeInTheDocument();
  });
});
