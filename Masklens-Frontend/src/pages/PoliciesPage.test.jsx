import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PoliciesPage from './PoliciesPage';

const mockListPolicies = vi.fn();
const mockListStrategies = vi.fn();
const mockListResults = vi.fn();
const mockListRoles = vi.fn();
const mockGetPolicy = vi.fn();
const mockGetPolicyVersions = vi.fn();
const mockCreateDefenseDraft = vi.fn();
const mockEvaluatePolicy = vi.fn();
const mockLoadDatasources = vi.fn();

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      id: 'u-admin',
      username: 'admin',
      roles: ['ADMIN'],
      permissions: ['POLICY_VIEW', 'POLICY_MANAGE'],
    },
  }),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({
    showToast: vi.fn(),
  }),
}));

vi.mock('../services/api', () => ({
  classificationApi: {
    listResults: (...args) => mockListResults(...args),
  },
  policyApi: {
    listPolicies: (...args) => mockListPolicies(...args),
    listStrategies: (...args) => mockListStrategies(...args),
    getPolicy: (...args) => mockGetPolicy(...args),
    getPolicyVersions: (...args) => mockGetPolicyVersions(...args),
    createPolicy: vi.fn(),
    activatePolicy: vi.fn(),
    deactivatePolicy: vi.fn(),
    simulatePolicy: (...args) => mockEvaluatePolicy(...args),
    evaluate: (...args) => mockEvaluatePolicy(...args),
  },
  rbacApi: {
    listRoles: (...args) => mockListRoles(...args),
  },
  sentinelApi: {
    createDefenseDraft: (...args) => mockCreateDefenseDraft(...args),
  },
  loadDatasourceOptions: (...args) => mockLoadDatasources(...args),
  extractApiError: (err, fallback) => ({
    message: err?.message || fallback,
  }),
  formatEngineLabel: (t) => String(t || 'SQLite'),
}));

const samplePolicies = [
  {
    id: 101,
    policyName: 'Mask Customer Email',
    roleName: 'ANALYST',
    tableName: 'customers',
    columnName: 'emailid',
    accessType: 'MASK',
    maskingStrategyName: 'EMAIL_PARTIAL',
    policyStatus: 'ACTIVE',
    priority: 10,
    connectionId: 'saffron_bank',
  },
];

describe('PoliciesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadDatasources.mockResolvedValue([{ connectionId: 'saffron_bank', type: 'sqlite' }]);
    mockListPolicies.mockResolvedValue(samplePolicies);
    mockListStrategies.mockResolvedValue([
      { id: 1, name: 'EMAIL_PARTIAL', strategyName: 'EMAIL_PARTIAL' },
      { id: 2, name: 'FULL_REDACT', strategyName: 'FULL_REDACT' },
    ]);
    mockEvaluatePolicy.mockResolvedValue({
      decision: 'MASK',
      reasonCode: 'ROLE_MASK',
      explanation: 'Email is masked for ANALYST.',
    });
    mockCreateDefenseDraft.mockResolvedValue({
      id: 7,
      recommendedAccessType: 'MASK',
      recommendedStrategyType: 'EMAIL_PARTIAL',
      simulationResult: { beforeDecision: 'DENY' },
    });
    mockListRoles.mockResolvedValue([
      { id: 1, name: 'ADMIN' },
      { id: 4, name: 'ANALYST' },
    ]);
    mockListResults.mockResolvedValue([
      {
        id: 10,
        connectionId: 'saffron_bank',
        tableName: 'customers',
        columnName: 'emailid',
        sensitivityLevel: 'HIGH',
        classificationStatus: 'APPROVED',
      },
    ]);
    mockGetPolicy.mockResolvedValue(samplePolicies[0]);
    mockGetPolicyVersions.mockResolvedValue([
      { id: 1, versionNumber: 1, policyStatus: 'ACTIVE', changeReason: 'Initial' },
    ]);
  });

  it('renders policy matrix with tab and filter controls', async () => {
    render(
      <MemoryRouter initialEntries={['/policies']}>
        <PoliciesPage view="matrix" />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockListPolicies).toHaveBeenCalled();
    });
    const selects = await screen.findAllByRole('combobox');
    if (selects.length >= 2) {
      fireEvent.change(selects[1], { target: { value: 'ACTIVE' } });
    }
    if (selects.length >= 3) {
      fireEvent.change(selects[2], { target: { value: 'MASK' } });
    }
    const tabBtns = screen.getAllByRole('button').filter((b) => /Strategies|Policies|Catalog/i.test(b.textContent || ''));
    for (const tb of tabBtns) fireEvent.click(tb);
  });

  it('renders create policy form and accepts field edits', async () => {
    render(
      <MemoryRouter initialEntries={['/policies/new']}>
        <PoliciesPage view="create" />
      </MemoryRouter>
    );

    expect(await screen.findByRole('button', { name: 'Create policy' })).toBeInTheDocument();
    const selects = screen.getAllByRole('combobox');
    for (const sel of selects) {
      const options = Array.from(sel.querySelectorAll('option'));
      if (options.length > 0) {
        fireEvent.change(sel, { target: { value: options[options.length - 1].value } });
      }
    }
    const textboxes = screen.getAllByRole('textbox');
    for (const tb of textboxes) {
      fireEvent.change(tb, { target: { value: 'Sample input' } });
    }
    const numInput = screen.queryByLabelText(/Priority/i);
    if (numInput) {
      fireEvent.change(numInput, { target: { value: '25' } });
    }
    fireEvent.click(screen.getByRole('button', { name: /Explain Current Decision/i }));
    fireEvent.click(screen.getByRole('button', { name: /Recommend Least-Privilege Draft/i }));
    await waitFor(() => {
      expect(mockCreateDefenseDraft).toHaveBeenCalled();
    });
    const cancelBtn = screen.getByRole('button', { name: /^Cancel$/i });
    fireEvent.click(cancelBtn);
  });

  it('handles policy load error gracefully', async () => {
    mockListPolicies.mockRejectedValue(new Error('Policy engine offline'));

    render(
      <MemoryRouter initialEntries={['/policies']}>
        <PoliciesPage view="matrix" />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Policy engine offline/i)).toBeInTheDocument();
  });

  it('renders policy detail view and handles missing policy error', async () => {
    mockGetPolicy.mockRejectedValue(new Error('Policy record missing'));
    mockGetPolicyVersions.mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={['/policies/999']}>
        <Routes>
          <Route path="/policies/:id" element={<PoliciesPage view="detail" />} />
          <Route path="/policies" element={<div>Policies List</div>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockGetPolicy).toHaveBeenCalledWith('999');
    });
  });

  it('renders resolved policy detail view with reason input and back button', async () => {
    mockGetPolicy.mockResolvedValue(samplePolicies[0]);
    mockGetPolicyVersions.mockResolvedValue([
      { id: 1, versionNumber: 1, policyStatus: 'ACTIVE', changeReason: 'Initial' },
    ]);

    render(
      <MemoryRouter initialEntries={['/policies/101']}>
        <Routes>
          <Route path="/policies/:id" element={<PoliciesPage view="detail" />} />
          <Route path="/policies" element={<div>Policies List</div>} />
        </Routes>
      </MemoryRouter>
    );

    const reasonInput = await screen.findByDisplayValue('Administrative policy state change');
    fireEvent.change(reasonInput, { target: { value: 'Compliance review update' } });
    const backBtn = screen.getByRole('button', { name: /Back/i });
    fireEvent.click(backBtn);
    expect(await screen.findByText('Policies List')).toBeInTheDocument();
  });

  it('renders inactive and DENY policy states on detail view', async () => {
    mockGetPolicy.mockResolvedValue({
      ...samplePolicies[0],
      policyStatus: 'INACTIVE',
      accessType: 'DENY',
      maskingStrategyName: null,
    });
    mockGetPolicyVersions.mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={['/policies/102']}>
        <Routes>
          <Route path="/policies/:id" element={<PoliciesPage view="detail" />} />
          <Route path="/policies" element={<div>Policies List</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByDisplayValue('Administrative policy state change')).toBeInTheDocument();
  });

  it('handles AI draft error and Back navigation on create form', async () => {
    mockEvaluatePolicy.mockRejectedValueOnce(new Error('Simulation unavailable'));
    mockCreateDefenseDraft.mockRejectedValueOnce(new Error('SentinelAI draft error'));

    render(
      <MemoryRouter initialEntries={['/policies/new']}>
        <Routes>
          <Route path="/policies/new" element={<PoliciesPage view="create" />} />
          <Route path="/policies" element={<div>Policies Home</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByRole('button', { name: 'Create policy' })).toBeInTheDocument();
    const stratSelect = screen.getByLabelText(/Masking Strategy/i);
    fireEvent.change(stratSelect, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /Explain Current Decision/i }));
    expect(await screen.findByText(/Simulation unavailable/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Recommend Least-Privilege Draft/i }));
    await waitFor(() => {
      expect(mockCreateDefenseDraft).toHaveBeenCalled();
    });
    const backBtn = screen.getByRole('button', { name: /Back/i });
    fireEvent.click(backBtn);
    expect(await screen.findByText('Policies Home')).toBeInTheDocument();
  });

  it('renders defense draft summary without simulation metadata', async () => {
    mockCreateDefenseDraft.mockResolvedValue({
      id: 8,
      recommendedAccessType: 'DENY',
      recommendedStrategyType: 'NONE',
      simulationResult: null,
    });

    render(
      <MemoryRouter initialEntries={['/policies/new']}>
        <PoliciesPage view="create" />
      </MemoryRouter>
    );

    expect(await screen.findByText(/customers\.emailid/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Recommend Least-Privilege Draft/i }));
    await waitFor(() => expect(mockCreateDefenseDraft).toHaveBeenCalled());
  });
});
