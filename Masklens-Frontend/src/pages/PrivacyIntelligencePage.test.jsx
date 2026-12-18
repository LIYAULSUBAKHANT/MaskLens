import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../context/ToastContext';
import { canAccessRoute, getRoleNavigation, ROLES } from '../permissions/rbac';
import { PrivacyRecommendationsPage, PrivacyRedactionPage } from './PrivacyIntelligencePage';
import InvestigationPanel from '../components/privacy/InvestigationPanel';

const mockUseAuth = vi.fn();
vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const mockListDrafts = vi.fn();
const mockApproveDraft = vi.fn();
const mockRejectDraft = vi.fn();
const mockNerHealth = vi.fn();
const mockNerRedact = vi.fn();

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    sentinelApi: {
      ...actual.sentinelApi,
      listDrafts: (...args) => mockListDrafts(...args),
      approveDraft: (...args) => mockApproveDraft(...args),
      rejectDraft: (...args) => mockRejectDraft(...args),
    },
    nerApi: {
      ...actual.nerApi,
      getHealth: (...args) => mockNerHealth(...args),
      redact: (...args) => mockNerRedact(...args),
    },
  };
});

function renderWithProviders(ui) {
  return render(
    <MemoryRouter>
      <ToastProvider>{ui}</ToastProvider>
    </MemoryRouter>
  );
}

describe('Privacy Intelligence RBAC & Navigation', () => {
  it('shows Privacy Intelligence nav group for authorized POLICY_VIEW users only', () => {
    const adminNav = getRoleNavigation(ROLES.SECURITY_ADMIN, 0, {
      permissions: ['POLICY_VIEW', 'POLICY_MANAGE', 'QUERY_EXECUTE'],
      roles: ['ADMIN'],
      isAdmin: true,
    });
    expect(adminNav.some((i) => i.path === '/privacy-intelligence')).toBe(true);
    expect(adminNav.some((i) => i.path === '/privacy-intelligence/redaction')).toBe(true);

    const noPermNav = getRoleNavigation(ROLES.TELLER, 0, {
      permissions: [],
      roles: ['SUPPORT'],
    });
    expect(noPermNav.some((i) => i.path === '/privacy-intelligence')).toBe(false);
  });

  it('enforces route guard on /privacy-intelligence', () => {
    expect(
      canAccessRoute(ROLES.SECURITY_ADMIN, '/privacy-intelligence/recommendations', {
        permissions: ['POLICY_VIEW'],
      })
    ).toBe(true);
    expect(
      canAccessRoute(ROLES.TELLER, '/privacy-intelligence/recommendations', {
        permissions: [],
      })
    ).toBe(false);
  });
});

describe('PrivacyRecommendationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders persisted drafts and enforces POLICY_MANAGE for approval actions', async () => {
    mockListDrafts.mockResolvedValue([
      {
        id: 7,
        title: 'Mask customers.mob_no with LAST4',
        summary: 'Apply LAST4 masking for ANALYST.',
        connectionId: 'saffron_bank',
        tableName: 'customers',
        columnName: 'mob_no',
        roleName: 'ANALYST',
        recommendedAccessType: 'MASK',
        recommendedStrategyType: 'LAST4',
        evidenceSummary: 'Reproduced exposure',
        expectedImpact: 'Masks leading digits',
        sourceModel: 'qwen3.5:4b',
        status: 'PENDING_APPROVAL',
        simulationResult: { beforeDecision: 'ALLOW', afterDecision: 'MASK' },
      },
    ]);

    // Read-only viewer without POLICY_MANAGE
    mockUseAuth.mockReturnValue({
      currentUser: { username: 'auditor', permissions: ['POLICY_VIEW'], roles: ['AUDITOR'] },
    });
    const { unmount } = renderWithProviders(<PrivacyRecommendationsPage />);
    await waitFor(() => expect(screen.getByText('customers.mob_no')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(screen.queryByRole('button', { name: 'Approve & Apply Policy' })).toBeNull();
    expect(screen.getByText(/POLICY_MANAGE/)).toBeTruthy();
    unmount();

    // Admin with POLICY_MANAGE
    mockApproveDraft.mockResolvedValue({ draft: { status: 'APPROVED_AND_VERIFIED' } });
    mockUseAuth.mockReturnValue({
      currentUser: {
        username: 'admin',
        permissions: ['POLICY_VIEW', 'POLICY_MANAGE'],
        roles: ['ADMIN'],
        isAdmin: true,
      },
    });
    renderWithProviders(<PrivacyRecommendationsPage />);
    await waitFor(() => expect(screen.getByText('customers.mob_no')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.change(screen.getByLabelText(/Administrator Review Reason/i), {
      target: { value: 'Verified remediation for mob_no' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve & Apply Policy' }));
    await waitFor(() =>
      expect(mockApproveDraft).toHaveBeenCalledWith(7, 'Verified remediation for mob_no')
    );
  });
});

describe('PrivacyRedactionPage (NER)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNerHealth.mockResolvedValue({ loaded: true, model: 'en_core_web_sm' });
  });

  it('redacts text via real API and fails closed on 503 without echoing raw text as output', async () => {
    mockUseAuth.mockReturnValue({
      currentUser: {
        username: 'analyst',
        permissions: ['POLICY_VIEW', 'QUERY_EXECUTE'],
        roles: ['ANALYST'],
      },
    });
    mockNerRedact.mockResolvedValueOnce({
      success: true,
      redacted_text: 'Call [REDACTED_PHONE]',
      entity_count: 1,
      entities: [{ label: 'PHONE', start: 5, end: 15, source: 'deterministic_validator' }],
      model: 'en_core_web_sm',
      duration_ms: 8.2,
    });

    renderWithProviders(<PrivacyRedactionPage />);
    await waitFor(() => expect(screen.getByText(/Ready \(en_core_web_sm\)/)).toBeTruthy());

    fireEvent.change(screen.getByLabelText(/Input Text/i), {
      target: { value: 'Call 9876543210' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Redact Sensitive Entities' }));
    await waitFor(() => expect(screen.getByText('Call [REDACTED_PHONE]')).toBeTruthy());

    // Fail-closed 503 test
    mockNerRedact.mockRejectedValueOnce({
      response: { status: 503, data: { message: 'NER service down' } },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Redact Sensitive Entities' }));
    await waitFor(() => expect(screen.getByText('NER service down')).toBeTruthy());
    expect(screen.queryByText('Call [REDACTED_PHONE]')).toBeNull();
  });
});

describe('InvestigationPanel', () => {
  it('separates verified facts from error/retry states cleanly', () => {
    const onRetry = vi.fn();
    renderWithProviders(
      <InvestigationPanel
        open
        onClose={() => {}}
        title="Investigate customers.mob_no"
        verifiedFacts={[{ label: 'Datasource', value: 'saffron_bank' }]}
        error="Local AI analysis timed out (fail-closed)."
        onRetry={onRetry}
      />
    );
    expect(screen.getByText('saffron_bank')).toBeTruthy();
    expect(screen.getByText(/timed out/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
