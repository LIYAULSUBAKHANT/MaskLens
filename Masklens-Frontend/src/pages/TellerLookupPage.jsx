import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../context/ToastContext';
import { accessRequestApi, classificationApi, extractApiError, queryApi } from '../services/api';
import { MaskBadge, Modal } from '../components/ui/SharedUI';
import { SearchIcon } from '../components/Icons';

// Predefined server-safe customer lookup for SUPPORT persona (NO user SQL editing)
const SUPPORT_CUSTOMER_LOOKUP_SQL =
  'SELECT cust_nm, dob_dt, mob_no, emailid FROM customers WHERE cust_nm LIKE ? LIMIT 25';
const MIN_SEARCH_CHARS = 2;

function normalizeSearchTerm(raw) {
  return String(raw || '')
    .replace(/[%_]/g, '')
    .trim();
}

export default function TellerLookupPage() {
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [submittedTerm, setSubmittedTerm] = useState('');
  const [rows, setRows] = useState([]);
  const [explainMyMask, setExplainMyMask] = useState([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [validationMsg, setValidationMsg] = useState('');

  const [reqModalCol, setReqModalCol] = useState(null);
  const [reqDuration, setReqDuration] = useState(30);
  const [reqReason, setReqReason] = useState('Customer verification request at branch counter');
  const [submitting, setSubmitting] = useState(false);
  const [clsByColumn, setClsByColumn] = useState({});

  useEffect(() => {
    let active = true;
    classificationApi
      .listResults({ connectionId: 'saffron_bank' })
      .then((list) => {
        if (!active || !Array.isArray(list)) return;
        const map = {};
        for (const item of list) {
          if (item?.tableName === 'customers' && item?.columnName) {
            map[item.columnName] = item;
          }
        }
        setClsByColumn(map);
      })
      .catch(() => {
        // Fallback safely to explainMyMask metadata when POLICY_VIEW catalog is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const runSearch = useCallback(async (searchTerm) => {
    const cleanTerm = normalizeSearchTerm(searchTerm);
    if (cleanTerm.length < MIN_SEARCH_CHARS) {
      setValidationMsg(`Enter at least ${MIN_SEARCH_CHARS} characters to search customers.`);
      return;
    }

    setValidationMsg('');
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await queryApi.execute({
        connectionId: 'saffron_bank',
        sql: SUPPORT_CUSTOMER_LOOKUP_SQL,
        parameters: [`%${cleanTerm}%`],
      });
      setRows(res?.rows || []);
      setExplainMyMask(res?.explainMyMask || []);
      setSelectedIdx(0);
      setSubmittedTerm(cleanTerm);
      setHasSearched(true);
    } catch (err) {
      const parsed = extractApiError(
        err,
        'Unable to search authorized customer records. Security policy or column approval may be required.'
      );
      setErrorMsg(`${parsed.code}: ${parsed.message}`);
      setRows([]);
      setExplainMyMask([]);
      setHasSearched(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    runSearch(query);
  };

  const handleQueryChange = (e) => {
    const nextValue = e.target.value;
    setQuery(nextValue);
    setValidationMsg('');

    if (nextValue.trim() === '') {
      setSubmittedTerm('');
      setRows([]);
      setExplainMyMask([]);
      setSelectedIdx(0);
      setHasSearched(false);
      setErrorMsg('');
    }
  };

  const handleClearSearch = () => {
    setQuery('');
    setSubmittedTerm('');
    setRows([]);
    setExplainMyMask([]);
    setSelectedIdx(0);
    setHasSearched(false);
    setErrorMsg('');
    setValidationMsg('');
  };

  const matches = rows;
  const activeCustomer = matches[selectedIdx] || matches[0] || null;

  const handleSubmitAccess = async () => {
    if (!reqModalCol || reqReason.trim().length < 5) {
      showToast('Enter a valid justification (min 5 characters).', { type: 'error' });
      return;
    }
    setSubmitting(true);
    try {
      await accessRequestApi.create({
        connectionId: 'saffron_bank',
        schemaName: 'main',
        tableName: 'customers',
        columnName: reqModalCol,
        requestedAccessLevel: 'ALLOW',
        justification: reqReason.trim(),
        requestedDurationMinutes: Number(reqDuration) || 30,
      });
      setReqModalCol(null);
      showToast(`Temporary access request submitted for customers.${reqModalCol}`);
    } catch (err) {
      showToast(extractApiError(err, 'Failed to submit access request.').message, {
        type: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="ml-page-title">Customer Lookup</h1>
            <span className="tech" style={{ background: '#EFF6FF', color: '#1D4ED8' }}>
              QUICK COUNTER SEARCH
            </span>
          </div>
          <div className="ml-page-sub">
            Fast search-first customer verification using authorized masked fields. SQL editing is
            disabled for Support operators.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn sec" onClick={() => navigate('/explain')}>
            Explain My Mask
          </button>
          <button
            type="button"
            className="btn pri"
            onClick={() => runSearch(submittedTerm)}
            disabled={loading || submittedTerm.length < MIN_SEARCH_CHARS}
          >
            Refresh
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          className="ml-banner-amber"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            className="btn sec"
            style={{ height: 30, padding: '0 10px', fontSize: 12 }}
            onClick={() => navigate('/access-requests')}
          >
            Request column access
          </button>
        </div>
      )}

      <form
        onSubmit={handleSearchSubmit}
        style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 580 }}
      >
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 240 }}>
            <SearchIcon
              size={17}
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: '#5F6B7E',
              }}
            />
            <input
              className="in"
              value={query}
              onChange={handleQueryChange}
              placeholder="Search customer by name (min 2 characters)..."
              style={{ paddingLeft: 38 }}
              aria-label="Search customer by name"
            />
          </div>
          <button type="submit" className="btn pri" disabled={loading}>
            {loading ? 'Searching...' : 'Search'}
          </button>
          {(query || hasSearched) && (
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
          <div style={{ fontSize: 12.5, color: '#B45309', fontWeight: 500 }}>{validationMsg}</div>
        )}
      </form>

      <div className="ml-split-tree" style={{ gridTemplateColumns: '300px 1fr' }}>
        <div className="bx" style={{ padding: 14 }}>
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: '#5F6B7E',
              textTransform: 'uppercase',
              marginBottom: 8,
            }}
          >
            Masked Matches ({matches.length})
          </div>
          {loading ? (
            <div style={{ padding: 12, color: '#5F6B7E', fontSize: 13 }}>
              Searching authorized records...
            </div>
          ) : errorMsg ? (
            <div style={{ padding: 12, color: '#B91C1C', fontSize: 13 }}>
              Unable to complete search. Review the security notice above.
            </div>
          ) : !hasSearched ? (
            <div style={{ padding: 12, color: '#5F6B7E', fontSize: 13 }}>
              Search for a customer to view authorized records.
            </div>
          ) : matches.length === 0 ? (
            <div style={{ padding: 12, color: '#5F6B7E', fontSize: 13 }}>No customers found.</div>
          ) : (
            matches.map((c, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setSelectedIdx(idx)}
                className={`nv ${idx === selectedIdx ? 'on' : ''}`}
                style={{
                  height: 'auto',
                  padding: '10px 12px',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  marginBottom: 4,
                }}
              >
                <span style={{ fontWeight: 600 }}>{c.cust_nm || `Record #${idx + 1}`}</span>
                <span className="m" style={{ fontSize: 12, color: '#5F6B7E' }}>
                  {c.mob_no || c.emailid || 'Masked'}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="bx" style={{ padding: '22px 26px' }}>
          {!activeCustomer ? (
            <div style={{ color: '#5F6B7E' }}>
              {loading
                ? 'Searching authorized records...'
                : !hasSearched
                  ? 'Search for a customer to view authorized records.'
                  : 'No matching customer selected.'}
            </div>
          ) : (
            <>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 16,
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                    {activeCustomer.cust_nm || 'Protected Customer'}
                  </h2>
                  <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 4 }}>
                    Basic authorized summary returned dynamically by MaskLens Query Gateway
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {activeCustomer.cust_nm && (
                    <button
                      type="button"
                      className="btn sec"
                      style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                      onClick={() =>
                        navigate(
                          `/customer-profiles?customer=${encodeURIComponent(activeCustomer.cust_nm)}`
                        )
                      }
                    >
                      Open Full Profile
                    </button>
                  )}
                  <MaskBadge mode="MASK" />
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 14,
                }}
              >
                {Object.entries(activeCustomer).map(([colName, val]) => {
                  const exp = explainMyMask.find(
                    (e) => (e.fieldName || e.columnName) === colName || e.column === colName
                  );
                  const decision = exp?.decision || 'DENY';
                  const cls = clsByColumn[colName] || null;
                  const isQuarantined = Boolean(
                    cls?.isQuarantined ||
                    cls?.currentClassification === 'QUARANTINED' ||
                    exp?.reasonCode === 'COLUMN_QUARANTINED'
                  );
                  const isApprovedClass = cls
                    ? !isQuarantined &&
                      (cls.reviewStatus === 'APPROVED' || cls.reviewStatus === 'CHANGED')
                    : !isQuarantined &&
                      (exp?.reasonCode === 'ACTIVE_MASK_POLICY' ||
                        exp?.reasonCode === 'CONFLICT_RESOLVED_BY_PRECEDENCE');
                  const canRequestAllow = isApprovedClass && decision === 'MASK';

                  return (
                    <div
                      key={colName}
                      style={{ padding: 14, borderRadius: 10, border: '1px solid #E3E8EF' }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          marginBottom: 6,
                        }}
                      >
                        <span className="lb m">{colName}</span>
                        <MaskBadge mode={decision} />
                      </div>
                      <div className="m" style={{ fontWeight: 600, fontSize: 14 }}>
                        {String(val ?? 'Redacted')}
                      </div>
                      {canRequestAllow ? (
                        <button
                          type="button"
                          onClick={() => setReqModalCol(colName)}
                          style={{
                            marginTop: 8,
                            border: 0,
                            background: 'transparent',
                            color: '#2457D6',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            padding: 0,
                          }}
                        >
                          Request temporary ALLOW
                        </button>
                      ) : decision === 'ALLOW' ? (
                        <div
                          style={{
                            marginTop: 8,
                            color: '#067647',
                            fontSize: 11.5,
                            fontWeight: 600,
                          }}
                        >
                          Authorized
                        </div>
                      ) : isQuarantined ? (
                        <div style={{ marginTop: 8, color: '#5F6B7E', fontSize: 11.5 }}>
                          Quarantined (review required)
                        </div>
                      ) : (
                        <div
                          style={{ marginTop: 8, color: '#5F6B7E', fontSize: 11.5 }}
                          title="Temporary grants only elevate an existing MASK policy to ALLOW and cannot override DENY or missing policies."
                        >
                          Needs active MASK policy first
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      <Modal
        open={Boolean(reqModalCol)}
        onClose={() => setReqModalCol(null)}
        title={`Request Temporary ALLOW: customers.${reqModalCol || ''}`}
        subtitle="Creates a time-bound Stage 13 request to temporarily elevate an approved MASK policy to ALLOW. Reviewed by Security Administration."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="fl" htmlFor="sup-dur">
              Duration (minutes)
            </label>
            <input
              id="sup-dur"
              type="number"
              min={5}
              max={1440}
              className="in"
              value={reqDuration}
              onChange={(e) => setReqDuration(e.target.value)}
            />
          </div>
          <div>
            <label className="fl" htmlFor="sup-reason">
              Justification
            </label>
            <textarea
              id="sup-reason"
              className="ta"
              rows={3}
              value={reqReason}
              onChange={(e) => setReqReason(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn sec" onClick={() => setReqModalCol(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn pri"
              disabled={submitting}
              onClick={handleSubmitAccess}
            >
              {submitting ? 'Submitting...' : 'Submit request'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
