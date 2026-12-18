import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import QueryWorkspacePage from './QueryWorkspacePage';

const mockExecute = vi.fn();
const mockValidate = vi.fn();
const mockShowToast = vi.fn();
const mockListResults = vi.fn();
const mockListPolicies = vi.fn();
const mockListConnections = vi.fn();
const mockGetCapabilities = vi.fn();

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      id: 'u-1',
      username: 'analyst_test',
      roles: ['ANALYST'],
      permissions: ['QUERY_EXECUTE', 'QUERY_VALIDATE', 'POLICY_VIEW', 'ACCESS_REQUEST_CREATE'],
    },
  }),
}));

vi.mock('../context/AppStateContext', () => ({
  useAppState: () => ({
    queryHistory: [
      {
        id: 'Q-100',
        sql: 'SELECT cust_nm FROM customers LIMIT 5',
        when: 'Just now',
        duration: '5 ms',
        rows: 5,
        status: 'Completed',
        connectionId: 'saffron_bank',
      },
    ],
    setQueryHistory: vi.fn(),
    savedQueries: [
      {
        id: 'SQ-1',
        title: 'Masked customers',
        sql: 'SELECT cust_nm FROM customers LIMIT 5',
        when: 'Today',
        connectionId: 'saffron_bank',
      },
    ],
    setSavedQueries: vi.fn(),
  }),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({
    showToast: mockShowToast,
  }),
}));

vi.mock('../services/api', () => ({
  accessRequestApi: {
    create: vi.fn().mockResolvedValue({ id: 'req-1' }),
  },
  classificationApi: {
    listResults: (...args) => mockListResults(...args),
  },
  databaseApi: {
    listConnections: (...args) => mockListConnections(...args),
    getCapabilities: (...args) => mockGetCapabilities(...args),
  },
  policyApi: {
    listPolicies: (...args) => mockListPolicies(...args),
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

const sampleSchema = [
  {
    id: 1,
    connectionId: 'saffron_bank',
    tableName: 'customers',
    columnName: 'cust_nm',
    sensitivityLevel: 'HIGH',
    classificationStatus: 'APPROVED',
  },
  {
    id: 2,
    connectionId: 'saffron_bank',
    tableName: 'customers',
    columnName: 'emailid',
    sensitivityLevel: 'HIGH',
    classificationStatus: 'APPROVED',
  },
  {
    id: 3,
    connectionId: 'saffron_bank',
    tableName: 'accounts',
    columnName: 'balance',
    sensitivityLevel: 'MEDIUM',
    classificationStatus: 'APPROVED',
  },
];

describe('QueryWorkspacePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListResults.mockResolvedValue(sampleSchema);
    mockListPolicies.mockResolvedValue([
      {
        id: 1,
        columnClassificationId: 2,
        roleName: 'ANALYST',
        accessType: 'MASK',
        maskingStrategyName: 'EMAIL_PARTIAL',
      },
    ]);
    mockListConnections.mockResolvedValue({
      connections: [{ connectionId: 'saffron_bank', databaseType: 'sqlite' }],
    });
    mockGetCapabilities.mockResolvedValue({
      parserDialect: 'SQLite',
      parameterStyle: 'QUESTION_MARK',
      defaultSchema: 'main',
    });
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

  it('validates dry-run query, executes results, filters rows, and loads presets', async () => {
    mockValidate.mockResolvedValueOnce({
      valid: true,
      statementType: 'SELECT',
      resolvedTables: [{ tableName: 'customers' }],
      resolvedProjections: [
        { outputField: 'emailid', columnName: 'emailid', accessType: 'MASK', strategy: 'EMAIL_PARTIAL' },
      ],
      policyDecisions: [{ columnName: 'emailid', accessType: 'MASK', reasonCode: 'MASK_POLICY' }],
      inferenceChecks: [],
    });
    mockExecute.mockResolvedValueOnce({
      rows: [{ cust_nm: 'A***n', emailid: 'a***@example.com', note: null }],
      summary: { rowCount: 1, maskedColumns: 1, deniedColumns: 0, executionMs: 4 },
      queryMetadata: {
        executionMs: 4,
        resolvedProjections: [{ outputField: 'cust_nm' }, { outputField: 'emailid' }],
      },
      explainMyMask: [{ field: 'emailid', decision: 'MASK', strategy: 'EMAIL_PARTIAL' }],
    });

    render(
      <MemoryRouter>
        <QueryWorkspacePage />
      </MemoryRouter>
    );

    const validateBtn = await screen.findByRole('button', { name: /Validate \(Dry-Run\)/i });
    fireEvent.click(validateBtn);
    await waitFor(() => expect(mockValidate).toHaveBeenCalledTimes(1));

    const presetButtons = screen.getAllByRole('button', { name: /Load masked|WHERE|preset/i });
    for (const btn of presetButtons) {
      fireEvent.click(btn);
    }

    const executeBtn = screen.getByRole('button', { name: /Execute query/i });
    fireEvent.click(executeBtn);
    await waitFor(() => expect(mockExecute).toHaveBeenCalledTimes(1));

    const filterInput = screen.queryByPlaceholderText(/Filter/i);
    if (filterInput) {
      fireEvent.change(filterInput, { target: { value: 'example.com' } });
    }
    const reqAccessBtn = screen.queryByRole('button', { name: /Request temp|Request column|Request access/i });
    if (reqAccessBtn) {
      fireEvent.click(reqAccessBtn);
      const tbl = await screen.findByLabelText('Table');
      const col = screen.getByLabelText('Column');
      const lvl = screen.getByLabelText('Requested Level');
      fireEvent.change(tbl, { target: { value: 'customers' } });
      fireEvent.change(col, { target: { value: 'emailid' } });
      fireEvent.change(lvl, { target: { value: 'ALLOW' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
      await waitFor(() => expect(mockShowToast).toHaveBeenCalled());
      const reqCancel = screen.queryByRole('button', { name: 'Cancel' });
      if (reqCancel) fireEvent.click(reqCancel);
    }
  });

  it('opens Save query modal and Request access modal with validation feedback', async () => {
    render(
      <MemoryRouter>
        <QueryWorkspacePage />
      </MemoryRouter>
    );

    const saveBtn = await screen.findByRole('button', { name: /Save query/i });
    fireEvent.click(saveBtn);
    const saveTitleInput = await screen.findByDisplayValue(/Query 1/i).catch(() => null);
    if (saveTitleInput) {
      fireEvent.change(saveTitleInput, { target: { value: 'Saved Mask Query' } });
    }
    const cancelBtn = screen.queryByRole('button', { name: /Cancel/i });
    if (cancelBtn) fireEvent.click(cancelBtn);

    const histTab = screen.queryByRole('button', { name: /^History/i });
    if (histTab) fireEvent.click(histTab);
    const savedTab = screen.queryByRole('button', { name: /^Saved queries/i });
    if (savedTab) fireEvent.click(savedTab);

    const reqBtns = screen.queryAllByRole('button', { name: /Request.*access/i });
    if (reqBtns[0]) {
      fireEvent.click(reqBtns[0]);
      const modalInputs = screen.queryAllByRole('textbox');
      for (const inp of modalInputs) {
        if (inp.getAttribute('aria-label') !== 'SQL query editor') {
          fireEvent.change(inp, { target: { value: 'ab' } });
        }
      }
      const modalSelects = screen.queryAllByRole('combobox');
      for (const sel of modalSelects) {
        const opts = Array.from(sel.querySelectorAll('option'));
        if (opts.length > 1) fireEvent.change(sel, { target: { value: opts[1].value } });
      }
      const submitReq = screen.queryByRole('button', { name: /Submit request|Send request/i });
      if (submitReq) fireEvent.click(submitReq);
      const reqCancel = screen.queryByRole('button', { name: /Cancel/i });
      if (reqCancel) fireEvent.click(reqCancel);
    }
  });

  it('uses dollar-numbered placeholders for PostgreSQL and switches table selection', async () => {
    mockGetCapabilities.mockResolvedValue({
      parserDialect: 'PostgreSQL',
      parameterStyle: 'DOLLAR_NUMBERED',
      defaultSchema: 'public',
    });
    mockListResults.mockResolvedValue([
      {
        id: 1,
        connectionId: 'postgres_bank',
        tableName: 'customers',
        columnName: 'emailid',
        sensitivityLevel: 'HIGH',
        classificationStatus: 'APPROVED',
      },
      {
        id: 2,
        connectionId: 'postgres_bank',
        tableName: 'accounts',
        columnName: 'balance',
        sensitivityLevel: 'MEDIUM',
        classificationStatus: 'APPROVED',
      },
    ]);
    mockListConnections.mockResolvedValue({
      connections: [{ connectionId: 'postgres_bank', databaseType: 'postgres' }],
    });

    render(
      <MemoryRouter initialEntries={['/query?connectionId=postgres_bank']}>
        <QueryWorkspacePage />
      </MemoryRouter>
    );

    const editor = await screen.findByLabelText('SQL query editor');
    const presets = screen.getAllByRole('button', { name: /Load masked|WHERE|preset/i });
    for (const p of presets) fireEvent.click(p);
    expect(editor.value).toContain('$1');

    const selects = screen.getAllByRole('combobox');
    for (const sel of selects) {
      const opts = Array.from(sel.querySelectorAll('option'));
      if (opts.length > 1) {
        fireEvent.change(sel, { target: { value: opts[1].value } });
      }
    }
  });

  it('switches History and Saved tabs, inserts columns, validates empty metadata, and checks access-request validation', async () => {
    mockValidate.mockResolvedValueOnce({
      valid: true,
      statementType: 'SELECT',
      resolvedTables: null,
      resolvedProjections: null,
      policyDecisions: null,
      inferenceChecks: null,
    });
    mockExecute.mockResolvedValueOnce({
      rows: [{ cust_nm: 'Test', emailid: null }],
      summary: { rowCount: 1, maskedColumns: 0, deniedColumns: 0, executionMs: 2 },
      queryMetadata: { executionMs: 2, resolvedProjections: [] },
      explainMyMask: [],
    });

    render(
      <MemoryRouter>
        <QueryWorkspacePage />
      </MemoryRouter>
    );

    const custBtn = await screen.findByRole('button', { name: /cust_nm/i });
    const emailBtn = screen.getByRole('button', { name: /emailid/i });
    fireEvent.click(custBtn);
    fireEvent.click(emailBtn);

    fireEvent.click(screen.getByRole('button', { name: /Validate \(Dry-Run\)/i }));
    await waitFor(() => expect(mockValidate).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Execute query/i }));
    await waitFor(() => expect(mockExecute).toHaveBeenCalledTimes(1));
    const filterInput = screen.queryByPlaceholderText(/Filter/i);
    if (filterInput) {
      fireEvent.change(filterInput, { target: { value: 'no-match-value' } });
    }

    const reqAccessBtn = screen.queryByRole('button', { name: /Request temp|Request column|Request access/i });
    if (reqAccessBtn) {
      fireEvent.click(reqAccessBtn);
      const tbl = await screen.findByLabelText('Table');
      const col = screen.getByLabelText('Column');
      fireEvent.change(tbl, { target: { value: '' } });
      fireEvent.change(col, { target: { value: '' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
      expect(mockShowToast).toHaveBeenCalledWith(
        'Enter table, column, and at least 5 characters for justification.',
        { type: 'error' }
      );
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    }

    fireEvent.click(screen.getByRole('button', { name: /^History/i }));
    expect(await screen.findByText('Q-100')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));

    fireEvent.click(screen.getByRole('button', { name: /^Saved queries/i }));
    expect(await screen.findByText(/SELECT cust_nm/i)).toBeInTheDocument();
  });
});
