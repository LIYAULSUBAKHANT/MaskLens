import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext';
import { useToast } from '../context/ToastContext';
import {
  accessRequestApi,
  classificationApi,
  extractApiError,
  policyApi,
  queryApi,
} from '../services/api';
import { MaskBadge, Modal } from '../components/ui/SharedUI';
import { SearchIcon } from '../components/Icons';

const MIN_PROFILE_SEARCH_CHARS = 2;

const PROFILE_SECTION_SCHEMA = [
  {
    id: 'personal',
    number: '1',
    title: 'Personal Information',
    subtitle: 'Identity & demographic attributes from customers',
    tableName: 'customers',
    fields: [
      { tableName: 'customers', columnName: 'cust_nm', label: 'Customer Name' },
      { tableName: 'customers', columnName: 'dob_dt', label: 'Date of Birth' },
      { tableName: 'customers', columnName: 'gender', label: 'Gender' },
      { tableName: 'customers', columnName: 'pita_nm', label: 'Father / Guardian Name' },
      { tableName: 'customers', columnName: 'occupation', label: 'Occupation' },
      { tableName: 'customers', columnName: 'customer_since', label: 'Customer Since' },
      { tableName: 'customers', columnName: 'preferred_lang', label: 'Preferred Language' },
    ],
  },
  {
    id: 'contact',
    number: '2',
    title: 'Contact Information',
    subtitle: 'Phone, email & residential address from customers',
    tableName: 'customers',
    fields: [
      { tableName: 'customers', columnName: 'mob_no', label: 'Primary Mobile' },
      { tableName: 'customers', columnName: 'emailid', label: 'Email Address' },
      { tableName: 'customers', columnName: 'alt_mob', label: 'Alternate Mobile' },
      { tableName: 'customers', columnName: 'addr_line1', label: 'Address Line 1' },
      { tableName: 'customers', columnName: 'city', label: 'City' },
      { tableName: 'customers', columnName: 'state', label: 'State' },
      { tableName: 'customers', columnName: 'pincode', label: 'PIN Code' },
    ],
  },
  {
    id: 'account',
    number: '3',
    title: 'Account Information',
    subtitle: 'Banking account & branch fields from accounts',
    tableName: 'accounts',
    fields: [
      { tableName: 'accounts', columnName: 'account_no', label: 'Account Number' },
      { tableName: 'accounts', columnName: 'acct_type', label: 'Account Type' },
      { tableName: 'accounts', columnName: 'acct_status', label: 'Account Status' },
      { tableName: 'accounts', columnName: 'ifsc', label: 'IFSC Code' },
      { tableName: 'accounts', columnName: 'branch_code', label: 'Branch Code' },
      { tableName: 'accounts', columnName: 'curr_bal', label: 'Current Balance' },
    ],
  },
  {
    id: 'kyc',
    number: '4',
    title: 'KYC Information',
    subtitle: 'Identity & compliance verification fields from kyc_records',
    tableName: 'kyc_records',
    fields: [
      { tableName: 'kyc_records', columnName: 'pan_no', label: 'PAN Number' },
      { tableName: 'kyc_records', columnName: 'aadhaar_no', label: 'Aadhaar Number' },
      { tableName: 'kyc_records', columnName: 'kyc_status', label: 'KYC Status' },
      { tableName: 'kyc_records', columnName: 'kyc_mode', label: 'Verification Mode' },
      { tableName: 'kyc_records', columnName: 'ovd_type', label: 'OVD Document Type' },
      { tableName: 'kyc_records', columnName: 'verified_on', label: 'Verified Date' },
    ],
  },
];

const ALL_PROFILE_FIELDS = PROFILE_SECTION_SCHEMA.flatMap((sec) => sec.fields);

function fieldKey(tableName, columnName) {
  return `${tableName}.${columnName}`;
}

function normalizeProfileSearchTerm(raw) {
  return String(raw || '')
    .replace(/[%_]/g, '')
    .trim();
}

function getInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'CU';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function CustomerProfilesPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();

  const [search, setSearch] = useState(() => searchParams.get('customer') || '');
  const [rows, setRows] = useState([]);
  const [explainList, setExplainList] = useState([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [activeSection, setActiveSection] = useState('all');
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [metaLoading, setMetaLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [validationMsg, setValidationMsg] = useState('');

  // Authoritative schema + policy status map keyed by "tableName.columnName"
  const [fieldGovernance, setFieldGovernance] = useState({});
  const [accessRequests, setAccessRequests] = useState([]);

  // Temporary access modal
  const [reqTarget, setReqTarget] = useState(null);
  const [reqLevel, setReqLevel] = useState('ALLOW');
  const [reqDuration, setReqDuration] = useState(30);
  const [reqReason, setReqReason] = useState('Customer service profile verification');
  const [submittingReq, setSubmittingReq] = useState(false);

  const loadGovernanceContext = useCallback(async () => {
    setMetaLoading(true);
    try {
      const [clsList, myRequests] = await Promise.all([
        classificationApi.listResults({ connectionId: 'saffron_bank' }),
        accessRequestApi.list().catch(() => []),
      ]);

      setAccessRequests(Array.isArray(myRequests) ? myRequests : []);

      const clsMap = {};
      for (const item of clsList || []) {
        clsMap[fieldKey(item.tableName, item.columnName)] = item;
      }

      const nextGov = {};
      const evalJobs = [];

      for (const f of ALL_PROFILE_FIELDS) {
        const key = fieldKey(f.tableName, f.columnName);
        const cls = clsMap[key] || null;
        if (!cls) {
          nextGov[key] = {
            tableName: f.tableName,
            columnName: f.columnName,
            classification: 'UNKNOWN',
            isQuarantined: true,
            reviewStatus: 'PENDING_REVIEW',
            decision: 'DENY',
            strategyName: null,
            reasonCode: 'UNKNOWN_OR_UNDISCOVERED_COLUMN',
            explanation: 'Column metadata not discovered for active connection.',
            canRequestAccess: false,
            temporaryGrantExpiresAt: null,
          };
          continue;
        }

        if (cls.isQuarantined || cls.currentClassification === 'QUARANTINED') {
          nextGov[key] = {
            tableName: f.tableName,
            columnName: f.columnName,
            classification: cls.currentClassification,
            isQuarantined: true,
            reviewStatus: cls.reviewStatus,
            decision: 'DENY',
            strategyName: null,
            reasonCode: 'COLUMN_QUARANTINED',
            explanation: 'Quarantined pending administrator classification review.',
            canRequestAccess: false,
            temporaryGrantExpiresAt: null,
          };
          continue;
        }

        evalJobs.push(
          policyApi
            .evaluate({ columnClassificationId: cls.id })
            .then((evalRes) => {
              const dec = evalRes?.data;
              const exp = evalRes?.explain;
              const isApprovedClass =
                cls.reviewStatus === 'APPROVED' || cls.reviewStatus === 'CHANGED';
              nextGov[key] = {
                tableName: f.tableName,
                columnName: f.columnName,
                classification: cls.currentClassification,
                isQuarantined: false,
                reviewStatus: cls.reviewStatus,
                decision: dec?.decision || 'DENY',
                strategyName: dec?.maskingStrategy?.name || exp?.strategyName || null,
                reasonCode: dec?.reasonCode || exp?.reasonCode || 'NO_ACTIVE_POLICY_DEFAULT_DENY',
                explanation: dec?.explanation || exp?.explanation || '',
                canRequestAccess: isApprovedClass && dec?.decision === 'MASK',
                temporaryGrantExpiresAt: dec?.temporaryGrantExpiresAt || null,
              };
            })
            .catch(() => {
              nextGov[key] = {
                tableName: f.tableName,
                columnName: f.columnName,
                classification: cls.currentClassification,
                isQuarantined: false,
                reviewStatus: cls.reviewStatus,
                decision: 'DENY',
                strategyName: null,
                reasonCode: 'NO_ACTIVE_POLICY_DEFAULT_DENY',
                explanation: 'Policy evaluation unavailable; fail-closed DENY enforced.',
                canRequestAccess: false,
                temporaryGrantExpiresAt: null,
              };
            })
        );
      }

      await Promise.all(evalJobs);
      setFieldGovernance(nextGov);
      return nextGov;
    } catch {
      return {};
    } finally {
      setMetaLoading(false);
    }
  }, []);

  const authorizedCustomerCols = useMemo(() => {
    const fallback = ['cust_nm', 'dob_dt', 'mob_no', 'emailid'];
    const entries = Object.values(fieldGovernance).filter(
      (g) => g.tableName === 'customers' && !g.isQuarantined && g.decision !== 'DENY'
    );
    if (entries.length === 0) return fallback;
    const cols = entries.map((e) => e.columnName);
    if (!cols.includes('cust_nm')) cols.unshift('cust_nm');
    return Array.from(new Set(cols));
  }, [fieldGovernance]);

  const runProfileSearch = useCallback(
    async (rawTerm, govOverride) => {
      const cleanTerm = normalizeProfileSearchTerm(rawTerm);
      if (cleanTerm.length < MIN_PROFILE_SEARCH_CHARS) {
        setValidationMsg(
          `Enter at least ${MIN_PROFILE_SEARCH_CHARS} characters to search customer profiles.`
        );
        return;
      }

      const govSource = govOverride || fieldGovernance;
      const dynamicCols = Object.values(govSource)
        .filter((g) => g.tableName === 'customers' && !g.isQuarantined && g.decision !== 'DENY')
        .map((g) => g.columnName);
      const selectCols = Array.from(
        new Set(
          dynamicCols.length > 0
            ? ['cust_nm', ...dynamicCols]
            : ['cust_nm', 'dob_dt', 'mob_no', 'emailid']
        )
      );
      const sql = `SELECT ${selectCols.join(', ')} FROM customers WHERE cust_nm LIKE ? LIMIT 20`;

      setValidationMsg('');
      setLoading(true);
      setErrorMsg('');
      try {
        const res = await queryApi.execute({
          connectionId: 'saffron_bank',
          sql,
          parameters: [`%${cleanTerm}%`],
        });
        setRows(res?.rows || []);
        setExplainList(res?.explainMyMask || []);
        setSelectedIdx(0);
        setHasSearched(true);
      } catch (err) {
        const parsed = extractApiError(err, 'Customer profile lookup restricted by active policy.');
        setErrorMsg(`${parsed.code}: ${parsed.message}`);
        setRows([]);
        setExplainList([]);
        setHasSearched(true);
      } finally {
        setLoading(false);
      }
    },
    [fieldGovernance]
  );

  useEffect(() => {
    let active = true;
    const initialCustomer = searchParams.get('customer') || '';
    loadGovernanceContext().then((gov) => {
      if (!active) return;
      const cleanInitial = normalizeProfileSearchTerm(initialCustomer);
      if (cleanInitial.length >= MIN_PROFILE_SEARCH_CHARS) {
        runProfileSearch(cleanInitial, gov);
      }
    });
    return () => {
      active = false;
    };
    // Initial governance discovery & optional deep-link lookup once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    runProfileSearch(search);
  };

  const handleSearchChange = (e) => {
    const nextValue = e.target.value;
    setSearch(nextValue);
    setValidationMsg('');

    if (nextValue.trim() === '') {
      setRows([]);
      setExplainList([]);
      setSelectedIdx(0);
      setHasSearched(false);
      setErrorMsg('');
      if (searchParams.has('customer')) {
        setSearchParams({}, { replace: true });
      }
    }
  };

  const handleClearSearch = () => {
    setSearch('');
    setRows([]);
    setExplainList([]);
    setSelectedIdx(0);
    setHasSearched(false);
    setErrorMsg('');
    setValidationMsg('');
    if (searchParams.has('customer')) {
      setSearchParams({}, { replace: true });
    }
  };

  const handleSubmitAccessRequest = async () => {
    if (!reqTarget || reqReason.trim().length < 5) {
      showToast('Enter a business justification (minimum 5 characters).', { type: 'error' });
      return;
    }
    setSubmittingReq(true);
    try {
      await accessRequestApi.create({
        connectionId: 'saffron_bank',
        schemaName: 'main',
        tableName: reqTarget.tableName,
        columnName: reqTarget.columnName,
        requestedAccessLevel: 'ALLOW',
        justification: reqReason.trim(),
        requestedDurationMinutes: Number(reqDuration) || 30,
      });
      showToast(
        `Temporary access request submitted for ${reqTarget.tableName}.${reqTarget.columnName}`
      );
      setReqTarget(null);
      const updated = await accessRequestApi.list().catch(() => []);
      setAccessRequests(Array.isArray(updated) ? updated : []);
    } catch (err) {
      const parsed = extractApiError(err, 'Failed to submit access request.');
      showToast(`${parsed.code}: ${parsed.message}`, { type: 'error' });
    } finally {
      setSubmittingReq(false);
    }
  };

  const govValues = Object.values(fieldGovernance);
  const allowCount = govValues.filter((g) => g.decision === 'ALLOW').length;
  const maskCount = govValues.filter((g) => g.decision === 'MASK').length;
  const denyCount = govValues.filter((g) => g.decision === 'DENY').length;

  const list = rows;
  const cust = list[selectedIdx] || list[0] || null;

  const getFieldState = (field) => {
    const key = fieldKey(field.tableName, field.columnName);
    const gov = fieldGovernance[key];
    const exp =
      field.tableName === 'customers'
        ? explainList.find((e) => (e.fieldName || e.columnName) === field.columnName)
        : null;
    const rawVal = field.tableName === 'customers' && cust ? cust[field.columnName] : undefined;
    const decision = exp?.decision || gov?.decision || 'DENY';
    return {
      decision,
      classification: gov?.classification || 'QUARANTINED',
      isQuarantined: Boolean(gov?.isQuarantined),
      strategyName: exp?.strategyName || gov?.strategyName || null,
      reasonCode: exp?.reasonCode || gov?.reasonCode || 'NO_ACTIVE_POLICY_DEFAULT_DENY',
      explanation: exp?.explanation || gov?.explanation || '',
      canRequestAccess: Boolean(gov?.canRequestAccess),
      temporaryGrantExpiresAt: gov?.temporaryGrantExpiresAt || null,
      hasValue: rawVal !== undefined && decision !== 'DENY',
      displayValue: rawVal !== undefined ? String(rawVal) : null,
    };
  };

  const visibleSections =
    activeSection === 'all'
      ? PROFILE_SECTION_SCHEMA
      : PROFILE_SECTION_SCHEMA.filter((s) => s.id === activeSection);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="ml-page-title">Customer Profiles</h1>
            <span className="tech" style={{ background: '#F0FDF4', color: '#15803D' }}>
              STRUCTURED 360° GOVERNANCE VIEW
            </span>
          </div>
          <div className="ml-page-sub">
            Structured multi-section customer profile workspace showing live backend ALLOW / MASK /
            DENY states across Personal, Contact, Account, KYC, and Access Governance.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn sec" onClick={() => navigate('/explain')}>
            Explain My Mask
          </button>
          <button type="button" className="btn sec" onClick={() => navigate('/access-requests')}>
            All Requests
          </button>
        </div>
      </div>

      {/* Live Policy Breakdown Strip (distinct profile workspace header) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
          gap: 12,
        }}
      >
        <div className="bx" style={{ padding: '12px 16px' }}>
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              color: '#5F6B7E',
              textTransform: 'uppercase',
            }}
          >
            Allowed Fields
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: '#067647', marginTop: 4 }}>
            {metaLoading ? '—' : allowCount}
          </div>
        </div>
        <div className="bx" style={{ padding: '12px 16px' }}>
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              color: '#5F6B7E',
              textTransform: 'uppercase',
            }}
          >
            Dynamically Masked
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: '#B45309', marginTop: 4 }}>
            {metaLoading ? '—' : maskCount}
          </div>
        </div>
        <div className="bx" style={{ padding: '12px 16px' }}>
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              color: '#5F6B7E',
              textTransform: 'uppercase',
            }}
          >
            Denied / Quarantined
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: '#B42318', marginTop: 4 }}>
            {metaLoading ? '—' : denyCount}
          </div>
        </div>
        <div className="bx" style={{ padding: '12px 16px' }}>
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              color: '#5F6B7E',
              textTransform: 'uppercase',
            }}
          >
            My Access Requests
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: '#2457D6', marginTop: 4 }}>
            {metaLoading ? '—' : accessRequests.length}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="ml-banner-amber">
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="ml-split-tree" style={{ gridTemplateColumns: '320px 1fr' }}>
        {/* Left Directory Panel */}
        <div
          className="bx"
          style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: '#5F6B7E',
                textTransform: 'uppercase',
              }}
            >
              Customer Directory ({list.length})
            </span>
            <span className="m" style={{ fontSize: 11, color: '#5F6B7E' }}>
              {authorizedCustomerCols.length} auth cols
            </span>
          </div>

          <form
            onSubmit={handleSearchSubmit}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div style={{ position: 'relative' }}>
              <SearchIcon
                size={16}
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: '#5F6B7E',
                }}
              />
              <input
                className="in"
                value={search}
                onChange={handleSearchChange}
                placeholder="Search directory by name (min 2 chars)..."
                style={{ paddingLeft: 34 }}
                aria-label="Search customer profile by name"
              />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="btn pri" style={{ flex: 1 }} disabled={loading}>
                {loading ? 'Searching...' : 'Search Directory'}
              </button>
              {(search || hasSearched) && (
                <button
                  type="button"
                  className="btn sec"
                  onClick={handleClearSearch}
                  disabled={loading}
                >
                  Clear
                </button>
              )}
            </div>
            {validationMsg && (
              <div style={{ fontSize: 12, color: '#B45309', fontWeight: 500 }}>{validationMsg}</div>
            )}
          </form>

          <div style={{ borderTop: '1px solid #EEF1F6', paddingTop: 10 }}>
            {loading ? (
              <div style={{ padding: 10, color: '#5F6B7E', fontSize: 13 }}>
                Searching customer profiles...
              </div>
            ) : errorMsg ? (
              <div style={{ padding: 10, color: '#B91C1C', fontSize: 13 }}>
                Unable to load directory results. Review the policy notice above.
              </div>
            ) : !hasSearched ? (
              <div style={{ padding: 10, color: '#5F6B7E', fontSize: 13, lineHeight: 1.5 }}>
                Search for a customer to view authorized records.
              </div>
            ) : list.length === 0 ? (
              <div style={{ padding: 10, color: '#5F6B7E', fontSize: 13 }}>No customers found.</div>
            ) : (
              list.map((c, idx) => {
                const isSelected = idx === selectedIdx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedIdx(idx)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      textAlign: 'left',
                      padding: '10px 12px',
                      marginBottom: 6,
                      borderRadius: 10,
                      cursor: 'pointer',
                      border: isSelected ? '1px solid #2457D6' : '1px solid #E3E8EF',
                      background: isSelected ? '#EFF6FF' : '#FFFFFF',
                    }}
                  >
                    <div
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: '50%',
                        background: isSelected ? '#2457D6' : '#E2E8F0',
                        color: isSelected ? '#FFFFFF' : '#0F1B33',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 12,
                        fontWeight: 700,
                        flexShrink: 0,
                      }}
                    >
                      {getInitials(c.cust_nm)}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          fontSize: 13.5,
                          color: '#0F1B33',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {c.cust_nm || `Customer #${idx + 1}`}
                      </div>
                      <div
                        className="m"
                        style={{
                          fontSize: 11.5,
                          color: '#5F6B7E',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {c.mob_no || 'Masked'} · {c.emailid || 'Masked'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Structured 5-Section Profile Workspace */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {!cust ? (
            <div className="bx" style={{ padding: '28px 26px', color: '#5F6B7E' }}>
              <div style={{ fontWeight: 700, fontSize: 16, color: '#0F1B33', marginBottom: 6 }}>
                Structured Customer Governance Profile
              </div>
              <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
                {loading
                  ? 'Searching authorized directory...'
                  : !hasSearched
                    ? 'Search for a customer in the directory on the left to inspect organized Personal, Contact, Account, KYC, and Masking & Access Status sections.'
                    : 'No matching customer profile selected.'}
              </div>
            </div>
          ) : (
            <>
              {/* Customer Hero Card */}
              <div
                className="bx"
                style={{
                  padding: '20px 24px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 14,
                  borderLeft: '4px solid #2457D6',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <div
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: '50%',
                      background: '#2457D6',
                      color: '#FFFFFF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 16,
                      fontWeight: 700,
                    }}
                  >
                    {getInitials(cust.cust_nm)}
                  </div>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#0F1B33' }}>
                      {cust.cust_nm || 'Protected Profile'}
                    </h2>
                    <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 3 }}>
                      Connection: <span className="m">saffron_bank</span> · Read-only backend policy
                      enforcement active
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <MaskBadge mode="MASK" />
                  <span className="tech" style={{ background: '#EFF6FF', color: '#1D4ED8' }}>
                    {allowCount} ALLOW · {maskCount} MASK · {denyCount} DENY
                  </span>
                </div>
              </div>

              {/* Section Filter Bar */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {[
                  { id: 'all', label: 'All Sections (5)' },
                  { id: 'personal', label: '1. Personal Info' },
                  { id: 'contact', label: '2. Contact Info' },
                  { id: 'account', label: '3. Account Info' },
                  { id: 'kyc', label: '4. KYC Info' },
                  { id: 'governance', label: '5. Masking & Access Status' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={activeSection === tab.id ? 'btn pri' : 'btn sec'}
                    style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                    onClick={() => setActiveSection(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Sections 1 - 4 */}
              {(activeSection === 'all' || activeSection !== 'governance') &&
                visibleSections.map((section) => (
                  <div key={section.id} className="bx" style={{ padding: '18px 22px' }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 14,
                        paddingBottom: 10,
                        borderBottom: '1px solid #EEF1F6',
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 6,
                            background: '#EFF6FF',
                            color: '#1D4ED8',
                            fontWeight: 700,
                            fontSize: 12.5,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {section.number}
                        </span>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 15, color: '#0F1B33' }}>
                            {section.title}
                          </div>
                          <div style={{ fontSize: 12, color: '#5F6B7E' }}>{section.subtitle}</div>
                        </div>
                      </div>
                      <span className="lb m" style={{ fontSize: 11.5 }}>
                        table: {section.tableName}
                      </span>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
                        gap: 12,
                      }}
                    >
                      {section.fields.map((field) => {
                        const st = getFieldState(field);
                        return (
                          <div
                            key={fieldKey(field.tableName, field.columnName)}
                            style={{
                              padding: '12px 14px',
                              borderRadius: 10,
                              border: '1px solid #E3E8EF',
                              background: st.decision === 'DENY' ? '#F8FAFC' : '#FFFFFF',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'flex-start',
                                gap: 8,
                                marginBottom: 6,
                              }}
                            >
                              <div>
                                <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0F1B33' }}>
                                  {field.label}
                                </div>
                                <div className="m" style={{ fontSize: 11, color: '#5F6B7E' }}>
                                  {field.tableName}.{field.columnName}
                                </div>
                              </div>
                              <div
                                style={{
                                  display: 'flex',
                                  gap: 4,
                                  flexWrap: 'wrap',
                                  justifyContent: 'flex-end',
                                }}
                              >
                                <MaskBadge mode={st.decision} />
                                {st.isQuarantined && <MaskBadge mode="QUARANTINED" />}
                              </div>
                            </div>

                            {st.hasValue ? (
                              <div
                                className="m"
                                style={{ fontSize: 13.5, fontWeight: 600, color: '#0F1B33' }}
                              >
                                {st.displayValue || 'Empty'}
                              </div>
                            ) : (
                              <div
                                style={{ fontSize: 12.5, color: '#5F6B7E', fontStyle: 'italic' }}
                              >
                                {st.isQuarantined
                                  ? 'Quarantined — pending classification review'
                                  : 'Restricted by active security policy (DENY)'}
                              </div>
                            )}

                            <div
                              style={{
                                marginTop: 8,
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 8,
                                fontSize: 11,
                                color: '#5F6B7E',
                              }}
                            >
                              <span>
                                {st.strategyName ? `Strategy: ${st.strategyName}` : st.reasonCode}
                              </span>
                              {st.canRequestAccess ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReqTarget(field);
                                    setReqLevel('ALLOW');
                                  }}
                                  style={{
                                    border: 0,
                                    background: 'transparent',
                                    color: '#2457D6',
                                    fontSize: 11.5,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    padding: 0,
                                  }}
                                >
                                  Request temporary ALLOW
                                </button>
                              ) : st.isQuarantined ? (
                                <span style={{ color: '#5F6B7E', fontSize: 11 }}>
                                  Quarantined (review required)
                                </span>
                              ) : st.decision === 'DENY' ? (
                                <span style={{ color: '#5F6B7E', fontSize: 11 }}>
                                  Needs active MASK policy first
                                </span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

              {/* Section 5: Masking & Access Status */}
              {(activeSection === 'all' || activeSection === 'governance') && (
                <div className="bx" style={{ padding: '18px 22px' }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 14,
                      paddingBottom: 10,
                      borderBottom: '1px solid #EEF1F6',
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 6,
                          background: '#EFF6FF',
                          color: '#1D4ED8',
                          fontWeight: 700,
                          fontSize: 12.5,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        5
                      </span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15, color: '#0F1B33' }}>
                          Masking &amp; Access Status
                        </div>
                        <div style={{ fontSize: 12, color: '#5F6B7E' }}>
                          Live Stage 5 classifications, Stage 8 policy decisions &amp; Stage 13
                          temporary access grants
                        </div>
                      </div>
                    </div>
                  </div>

                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                      <thead>
                        <tr
                          style={{
                            borderBottom: '1px solid #E3E8EF',
                            textAlign: 'left',
                            color: '#5F6B7E',
                          }}
                        >
                          <th style={{ padding: '8px 10px' }}>Field</th>
                          <th style={{ padding: '8px 10px' }}>Classification</th>
                          <th style={{ padding: '8px 10px' }}>Decision</th>
                          <th style={{ padding: '8px 10px' }}>Strategy / Reason</th>
                          <th style={{ padding: '8px 10px' }}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ALL_PROFILE_FIELDS.map((field) => {
                          const st = getFieldState(field);
                          return (
                            <tr
                              key={fieldKey(field.tableName, field.columnName)}
                              style={{ borderBottom: '1px solid #EEF1F6' }}
                            >
                              <td style={{ padding: '8px 10px' }}>
                                <div style={{ fontWeight: 600, color: '#0F1B33' }}>
                                  {field.label}
                                </div>
                                <div className="m" style={{ fontSize: 11, color: '#5F6B7E' }}>
                                  {field.tableName}.{field.columnName}
                                </div>
                              </td>
                              <td style={{ padding: '8px 10px' }}>
                                <MaskBadge mode={st.classification} />
                              </td>
                              <td style={{ padding: '8px 10px' }}>
                                <MaskBadge mode={st.decision} />
                              </td>
                              <td
                                className="m"
                                style={{ padding: '8px 10px', color: '#3B475C', fontSize: 11.5 }}
                              >
                                {st.strategyName
                                  ? `${st.strategyName} (${st.reasonCode})`
                                  : st.reasonCode}
                              </td>
                              <td style={{ padding: '8px 10px' }}>
                                {st.canRequestAccess ? (
                                  <button
                                    type="button"
                                    className="btn sec"
                                    style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                                    onClick={() => {
                                      setReqTarget(field);
                                      setReqLevel('ALLOW');
                                    }}
                                  >
                                    Request ALLOW
                                  </button>
                                ) : st.decision === 'ALLOW' ? (
                                  <span
                                    style={{ color: '#067647', fontWeight: 600, fontSize: 11.5 }}
                                  >
                                    Authorized
                                  </span>
                                ) : st.isQuarantined ? (
                                  <span style={{ color: '#5F6B7E', fontSize: 11.5 }}>
                                    Admin classification review required
                                  </span>
                                ) : (
                                  <span
                                    style={{ color: '#5F6B7E', fontSize: 11.5 }}
                                    title="Temporary grants only elevate an existing MASK policy to ALLOW and cannot override DENY or missing policies."
                                  >
                                    Blocked (requires active MASK policy)
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid #EEF1F6' }}>
                    <div
                      style={{ fontWeight: 700, fontSize: 13.5, color: '#0F1B33', marginBottom: 8 }}
                    >
                      My Temporary Access Requests ({accessRequests.length})
                    </div>
                    {accessRequests.length === 0 ? (
                      <div style={{ fontSize: 12.5, color: '#5F6B7E' }}>
                        No temporary access requests submitted by your account yet.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {accessRequests.slice(0, 5).map((req) => (
                          <div
                            key={req.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              padding: '8px 12px',
                              borderRadius: 8,
                              border: '1px solid #E3E8EF',
                              fontSize: 12.5,
                              flexWrap: 'wrap',
                              gap: 8,
                            }}
                          >
                            <div>
                              <span className="m" style={{ fontWeight: 600 }}>
                                {req.tableName}.{req.columnName}
                              </span>{' '}
                              <span style={{ color: '#5F6B7E' }}>
                                · Requested {req.requestedAccessLevel} (
                                {req.requestedDurationMinutes}m)
                              </span>
                            </div>
                            <MaskBadge mode={req.status} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Modal
        open={Boolean(reqTarget)}
        onClose={() => setReqTarget(null)}
        title={`Request Temporary Access: ${reqTarget ? `${reqTarget.tableName}.${reqTarget.columnName}` : ''}`}
        subtitle="Creates a time-bound Stage 13 access request reviewed by Security Administration."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="fl" htmlFor="prof-level">
              Requested Access Level
            </label>
            <select
              id="prof-level"
              className="in"
              value={reqLevel}
              disabled
              onChange={(e) => setReqLevel(e.target.value)}
            >
              <option value="ALLOW">ALLOW (Temporary unmasked view for active MASK policy)</option>
            </select>
            <div style={{ fontSize: 11.5, color: '#5F6B7E', marginTop: 4 }}>
              Temporary grants can only elevate an approved MASK policy to ALLOW. DENY and
              QUARANTINED columns remain ineligible.
            </div>
          </div>
          <div>
            <label className="fl" htmlFor="prof-dur">
              Duration (minutes)
            </label>
            <input
              id="prof-dur"
              type="number"
              min={5}
              max={1440}
              className="in"
              value={reqDuration}
              onChange={(e) => setReqDuration(e.target.value)}
            />
          </div>
          <div>
            <label className="fl" htmlFor="prof-reason">
              Business Justification
            </label>
            <textarea
              id="prof-reason"
              className="ta"
              rows={3}
              value={reqReason}
              onChange={(e) => setReqReason(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn sec" onClick={() => setReqTarget(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn pri"
              disabled={submittingReq}
              onClick={handleSubmitAccessRequest}
            >
              {submittingReq ? 'Submitting...' : 'Submit request'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}

export function ComplaintsPage() {
  const { complaints, setComplaints } = useAppState();
  const { showToast } = useToast();
  const [selectedId, setSelectedId] = useState(complaints[0]?.id || 'CMP-4821');
  const [noteInput, setNoteInput] = useState('');
  const [newModal, setNewModal] = useState(false);
  const [newCust, setNewCust] = useState('Raj Kumar');
  const [newSubj, setNewSubj] = useState('');

  const active = complaints.find((c) => c.id === selectedId) || complaints[0];

  const handleAddNote = (e) => {
    e.preventDefault();
    if (!noteInput.trim() || !active) return;
    setComplaints((prev) =>
      prev.map((c) =>
        c.id === active.id
          ? {
              ...c,
              notes: [
                ...c.notes,
                { who: 'Support Operator', time: 'Just now', text: noteInput.trim() },
              ],
            }
          : c
      )
    );
    setNoteInput('');
    showToast(`Added service note to ${active.id}`);
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Customer Complaints (Local Support Queue)</h1>
          <div className="ml-page-sub">
            Customer service ticket workflow preserved in UI (no backend ticketing API in MaskLens
            PII gateway).
          </div>
        </div>
        <button type="button" className="btn pri" onClick={() => setNewModal(true)}>
          New complaint
        </button>
      </div>

      <div className="ml-split-tree" style={{ gridTemplateColumns: '320px 1fr' }}>
        <div className="bx" style={{ padding: 14 }}>
          {complaints.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedId(c.id)}
              className={`nv ${active?.id === c.id ? 'on' : ''}`}
              style={{
                height: 'auto',
                padding: '10px 12px',
                flexDirection: 'column',
                alignItems: 'flex-start',
                marginBottom: 4,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                <span className="m" style={{ fontWeight: 700 }}>
                  {c.id}
                </span>
                <MaskBadge mode={c.status} />
              </div>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{c.subject}</span>
              <span style={{ fontSize: 12, color: '#5F6B7E' }}>{c.customer}</span>
            </button>
          ))}
        </div>

        {active && (
          <div
            className="bx"
            style={{ padding: '22px 26px', display: 'flex', flexDirection: 'column', gap: 16 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>{active.subject}</h2>
                <div style={{ fontSize: 13, color: '#5F6B7E', marginTop: 4 }}>
                  {active.id} · {active.customer} ({active.customerId})
                </div>
              </div>
              <MaskBadge mode={active.status} />
            </div>

            <div style={{ borderTop: '1px solid #EEF1F6', paddingTop: 12 }}>
              {active.notes.map((n, i) => (
                <div
                  key={i}
                  style={{
                    padding: '10px 12px',
                    background: '#F8FAFC',
                    borderRadius: 8,
                    marginBottom: 8,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#5F6B7E' }}>
                    {n.who} · {n.time}
                  </div>
                  <div style={{ fontSize: 13.5, marginTop: 4 }}>{n.text}</div>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddNote} style={{ display: 'flex', gap: 10 }}>
              <input
                className="in"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Add internal service note..."
              />
              <button type="submit" className="btn pri">
                Add note
              </button>
            </form>
          </div>
        )}
      </div>

      <Modal open={newModal} onClose={() => setNewModal(false)} title="Log service complaint">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="fl" htmlFor="cmp-cust">
              Customer
            </label>
            <input
              id="cmp-cust"
              className="in"
              value={newCust}
              onChange={(e) => setNewCust(e.target.value)}
            />
          </div>
          <div>
            <label className="fl" htmlFor="cmp-sub">
              Subject
            </label>
            <input
              id="cmp-sub"
              className="in"
              value={newSubj}
              onChange={(e) => setNewSubj(e.target.value)}
              placeholder="Issue summary"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn sec" onClick={() => setNewModal(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn pri"
              onClick={() => {
                if (!newSubj.trim()) return;
                const rand = new Uint32Array(1);
                window.crypto.getRandomValues(rand);
                const created = {
                  id: `CMP-${4900 + (rand[0] % 99)}`,
                  customer: newCust.trim(),
                  customerId: 'CUS-LOCAL',
                  subject: newSubj.trim(),
                  status: 'Open',
                  created: 'Just now',
                  notes: [{ who: 'Support Operator', time: 'Just now', text: 'Ticket opened.' }],
                };
                setComplaints((prev) => [created, ...prev]);
                setSelectedId(created.id);
                setNewModal(false);
                setNewSubj('');
                showToast(`Created complaint ${created.id}`);
              }}
            >
              Create
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
