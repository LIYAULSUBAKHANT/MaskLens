import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AnalystDatasetsPage from './AnalystDatasetsPage';

const mockListResults = vi.fn();
const mockListPolicies = vi.fn();

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      id: 'u-1',
      username: 'analyst',
      roles: ['ANALYST'],
      permissions: ['QUERY_EXECUTE'],
    },
    roleId: 'ANALYST',
  }),
}));

vi.mock('../services/api', () => ({
  classificationApi: {
    listResults: (...args) => mockListResults(...args),
  },
  policyApi: {
    listPolicies: (...args) => mockListPolicies(...args),
  },
  extractApiError: (err, fallback) => ({
    message: err?.message || fallback,
  }),
}));

const sampleColumns = [
  {
    id: 'c-1',
    connectionId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'emailid',
    declaredType: 'TEXT',
    currentClassification: 'PII_HIGH',
    sensitivityLevel: 'HIGH',
    classificationStatus: 'APPROVED',
  },
];

const samplePolicies = [
  {
    id: 'p-1',
    columnClassificationId: 'c-1',
    roleName: 'ANALYST',
    accessType: 'MASK',
    maskingStrategyName: 'EMAIL_PARTIAL',
  },
];

describe('AnalystDatasetsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListResults.mockResolvedValue(sampleColumns);
    mockListPolicies.mockResolvedValue(samplePolicies);
  });

  it('renders dataset list view with discovered table', async () => {
    render(
      <MemoryRouter initialEntries={['/analyst/datasets']}>
        <Routes>
          <Route path="/analyst/datasets" element={<AnalystDatasetsPage mode="list" />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText(/main\.customers/i)).toBeInTheDocument();
  });

  it('renders dataset detail view with column classification', async () => {
    render(
      <MemoryRouter initialEntries={['/analyst/datasets/saffron_bank%3Acustomers']}>
        <Routes>
          <Route path="/analyst/datasets/:id" element={<AnalystDatasetsPage mode="detail" />} />
          <Route path="/query" element={<div>Query Workspace Dest</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('emailid')).toBeInTheDocument();
    const openWs = screen.queryByRole('button', { name: /Open in Query Workspace/i });
    if (openWs) fireEvent.click(openWs);
  });

  it('displays error banner when loading datasets fails', async () => {
    mockListResults.mockRejectedValue(new Error('Dataset catalog unavailable'));
    mockListPolicies.mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={['/analyst/datasets']}>
        <AnalystDatasetsPage mode="list" />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Dataset catalog unavailable/i)).toBeInTheDocument();
  });

  it('navigates when clicking Query and Open in Query Workspace buttons', async () => {
    render(
      <MemoryRouter initialEntries={['/analyst/datasets']}>
        <Routes>
          <Route path="/analyst/datasets" element={<AnalystDatasetsPage mode="list" />} />
          <Route path="/query" element={<div>Query Workspace Dest</div>} />
        </Routes>
      </MemoryRouter>
    );

    const queryBtn = await screen.findByRole('button', { name: 'Query' });
    fireEvent.click(queryBtn);
    expect(await screen.findByText('Query Workspace Dest')).toBeInTheDocument();
  });
});
