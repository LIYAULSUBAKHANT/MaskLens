import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  classificationApi,
  extractApiError,
  formatEngineLabel,
  loadDatasourceOptions,
  sentinelApi,
} from '../services/api';
import { ACTION_CAPABILITIES, hasPermission } from '../permissions/rbac';
import { MaskBadge, Modal, Pagination } from '../components/ui/SharedUI';
import InvestigationPanel, {
  formatSentinelErrorMessage,
  useElapsedSeconds,
} from '../components/privacy/InvestigationPanel';
import { SearchIcon } from '../components/Icons';

const CLASSIFICATION_OPTIONS = ['PII_HIGH', 'FINANCIAL_CONFIDENTIAL', 'PUBLIC', 'QUARANTINED'];

export default function ClassificationPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState('All');
  const [connections, setConnections] = useState([
    { connectionId: 'saffron_bank', type: 'sqlite' },
  ]);
  const [connectionId, setConnectionId] = useState('saffron_bank');
  const [items, setItems] = useState([]);
  const [latestSummary, setLatestSummary] = useState(null);
  const [search, setSearch] = useState('');
  const [clsFilter, setClsFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [runningCls, setRunningCls] = useState(false);
  const [error, setError] = useState('');

  const [detailModal, setDetailModal] = useState(null);
  const [historyList, setHistoryList] = useState([]);
  const [reviewAction, setReviewAction] = useState('APPROVE');
  const [reviewCategory, setReviewCategory] = useState('PII_HIGH');
  const [reviewReason, setReviewReason] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const [invTarget, setInvTarget] = useState(null);
  const [invLoading, setInvLoading] = useState(false);
  const [invError, setInvError] = useState('');
  const [invAnalysis, setInvAnalysis] = useState(null);
  const invElapsed = useElapsedSeconds(invLoading);

  const runColumnInvestigation = useCallback(async (col) => {
    setInvTarget(col);
    setInvLoading(true);
    setInvError('');
    setInvAnalysis(null);
    try {
      const res = await sentinelApi.analyze({
        connectionId: col.connectionId || connectionId,
        focusTable: col.tableName,
      });
      setInvAnalysis(res);
    } catch (err) {
      setInvError(formatSentinelErrorMessage(err));
    } finally {
      setInvLoading(false);
    }
  }, [connectionId]);

  const canReview = ACTION_CAPABILITIES.canApproveClassification(currentUser);
  const canManageDs = ACTION_CAPABILITIES.canManageConnections(currentUser);
  const canScan = hasPermission(currentUser, 'SCHEMA_SCAN');
  const canViewAudit = hasPermission(currentUser, 'AUDIT_VIEW');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [opts, listRes, summaryRes] = await Promise.all([
        loadDatasourceOptions({ canManageConnections: canManageDs }),
        tab === 'Quarantined'
          ? classificationApi.listQuarantined(connectionId)
          : tab === 'Pending'
            ? classificationApi.listPendingReview(connectionId)
            : classificationApi.listResults({ connectionId }),
        classificationApi.getLatest(connectionId).catch(() => null),
      ]);
      if (opts.length > 0) setConnections(opts);
      setItems(listRes || []);
      setLatestSummary(summaryRes);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load classifications.').message);
    } finally {
      setLoading(false);
    }
  }, [tab, connectionId, canManageDs]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRunClassification = async () => {
    setRunningCls(true);
    try {
      await classificationApi.runClassification({ connectionId });
      showToast(`Classification engine run completed for ${connectionId}.`);
      await loadData();
    } catch (err) {
      showToast(extractApiError(err, 'Classification run failed.').message, { type: 'error' });
    } finally {
      setRunningCls(false);
    }
  };

  const openDetailModal = async (col) => {
    setReviewAction('APPROVE');
    setReviewCategory(col.suggestedClassification === 'QUARANTINED' ? 'PUBLIC' : col.suggestedClassification);
    setReviewReason('');
    setHistoryList([]);
    try {
      const detail = await classificationApi.getDetail(col.id);
      setDetailModal(detail);
      if (canViewAudit) {
        try {
          const hist = await classificationApi.getHistory(col.id);
          setHistoryList(hist);
        } catch {
          setHistoryList([]);
        }
      }
    } catch (err) {
      showToast(extractApiError(err, 'Unable to load column evidence.').message, { type: 'error' });
    }
  };

  const handleSubmitReview = async (e) => {
    e.preventDefault();
    if (!detailModal?.classification) return;
    if (reviewReason.trim().length < 3) {
      showToast('Review reason must be at least 3 characters.', { type: 'error' });
      return;
    }

    setSubmittingReview(true);
    try {
      await classificationApi.review(detailModal.classification.id, {
        action: reviewAction,
        classification: reviewAction === 'CHANGE' ? reviewCategory : undefined,
        reason: reviewReason.trim(),
      });
      showToast(`Recorded ${reviewAction} decision for ${detailModal.classification.tableName}.${detailModal.classification.columnName}`);
      setDetailModal(null);
      await loadData();
    } catch (err) {
      showToast(extractApiError(err, 'Review submission failed.').message, { type: 'error' });
    } finally {
      setSubmittingReview(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((c) => {
      if (clsFilter !== 'ALL' && c.currentClassification !== clsFilter) return false;
      if (!q) return true;
      return (
        c.tableName.toLowerCase().includes(q) ||
        c.columnName.toLowerCase().includes(q) ||
        String(c.piiType || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, clsFilter]);

  const pageSize = 12;
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Classification &amp; Quarantine Review</h1>
          <div className="ml-page-sub">
            Review aggregate PII evidence (never raw values) and approve, change, or reject column classifications per datasource. Unapproved columns stay quarantined.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="sel-native"
            aria-label="Target datasource"
            value={connectionId}
            onChange={(e) => {
              setConnectionId(e.target.value);
              setPage(1);
            }}
          >
            {connections.map((c) => (
              <option key={c.connectionId} value={c.connectionId}>
                {c.connectionId} ({formatEngineLabel(c.type, c.connectionId)})
              </option>
            ))}
          </select>
          <MaskBadge
            mode={formatEngineLabel(
              connections.find((c) => c.connectionId === connectionId)?.type,
              connectionId
            )}
          />
          {canScan && (
            <button type="button" className="btn pri" disabled={runningCls} onClick={handleRunClassification}>
              {runningCls ? 'Running classification...' : 'Run classification'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      {latestSummary && (
        <div className="bx ml-kpi-4">
          <div style={{ padding: '16px 20px', borderRight: '1px solid #EEF1F6' }}>
            <div className="lb">Total Columns</div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{latestSummary.totalColumns ?? items.length}</div>
          </div>
          <div style={{ padding: '16px 20px', borderRight: '1px solid #EEF1F6' }}>
            <div className="lb">Pending Review</div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: '#92400E' }}>
              {latestSummary.pendingReviewCount ?? items.filter((c) => c.reviewStatus === 'PENDING_REVIEW').length}
            </div>
          </div>
          <div style={{ padding: '16px 20px', borderRight: '1px solid #EEF1F6' }}>
            <div className="lb">Quarantined</div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: '#B42318' }}>
              {latestSummary.quarantinedCount ?? items.filter((c) => c.isQuarantined).length}
            </div>
          </div>
          <div style={{ padding: '16px 20px' }}>
            <div className="lb">Run Connection</div>
            <div className="m" style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>
              {latestSummary.connectionId || 'saffron_bank'}
            </div>
          </div>
        </div>
      )}

      <div className="ml-tabs">
        {['All', 'Pending', 'Quarantined'].map((t) => (
          <button
            key={t}
            type="button"
            className={`ml-tab ${tab === t ? 'active' : ''}`}
            onClick={() => {
              setTab(t);
              setPage(1);
            }}
          >
            {t === 'All' ? 'All Columns' : t === 'Pending' ? 'Pending Review' : 'Quarantined'}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 220, maxWidth: 340 }}>
          <SearchIcon size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#5F6B7E' }} />
          <input
            className="in"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Filter table, column, or PII type..."
            style={{ paddingLeft: 36 }}
          />
        </div>
        <select
          className="sel-native"
          aria-label="Filter classification"
          value={clsFilter}
          onChange={(e) => {
            setClsFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="ALL">All Classifications</option>
          {CLASSIFICATION_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
      </div>

      <div className="bx ml-table-scroll">
        <div style={{ minWidth: 860 }}>
          <div className="row rh" style={{ gridTemplateColumns: '1.1fr 1fr .8fr 1.1fr .9fr .9fr 190px' }}>
            <span>Table.Column</span><span>PII Type</span><span>Confidence</span><span>Classification</span><span>Review Status</span><span>Quarantined</span><span>Action</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>Loading column classifications...</div>
          ) : paged.length === 0 ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>No columns match the active filters.</div>
          ) : (
            paged.map((c) => (
              <div key={c.id} className="row" style={{ gridTemplateColumns: '1.1fr 1fr .8fr 1.1fr .9fr .9fr 190px' }}>
                <div>
                  <div className="m" style={{ fontWeight: 600 }}>{c.tableName}.{c.columnName}</div>
                  <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>{c.connectionId} · {c.declaredType}</div>
                </div>
                <span className="m" style={{ fontSize: 12.5 }}>{c.piiType || 'UNCLASSIFIED'}</span>
                <span><MaskBadge mode={c.confidenceLevel || 'LOW'} /></span>
                <span><MaskBadge mode={c.currentClassification} /></span>
                <span><MaskBadge mode={c.reviewStatus} /></span>
                <span><MaskBadge mode={c.isQuarantined ? 'QUARANTINED' : 'APPROVED'} /></span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap' }}>
                  <button
                    type="button"
                    className="btn sec"
                    style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                    onClick={() => openDetailModal(c)}
                  >
                    {canReview ? 'Review' : 'Inspect'}
                  </button>
                  <button
                    type="button"
                    className="btn sec"
                    title="Investigate privacy risk with SentinelAI"
                    style={{ height: 30, padding: '0 9px', fontSize: 11.5 }}
                    onClick={() => runColumnInvestigation(c)}
                  >
                    Investigate
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      <Pagination total={filtered.length} page={page} pageSize={pageSize} onPageChange={setPage} />
      </div>

      <InvestigationPanel
        open={Boolean(invTarget)}
        onClose={() => setInvTarget(null)}
        title={invTarget ? `Investigate Privacy Risk: ${invTarget.tableName}.${invTarget.columnName}` : 'Privacy Risk Investigation'}
        subtitle="Advisory analysis only. AI never approves classifications or releases quarantined columns."
        verifiedFacts={
          invTarget
            ? [
                { label: 'Datasource', value: invTarget.connectionId || connectionId },
                { label: 'PII Type', value: invTarget.piiType || 'UNCLASSIFIED' },
                { label: 'Confidence', value: `${invTarget.confidenceScore ?? '—'}% (${invTarget.confidenceLevel || 'LOW'})` },
                { label: 'Classification', value: invTarget.currentClassification },
                { label: 'Review Status', value: invTarget.reviewStatus },
                { label: 'Quarantined', value: invTarget.isQuarantined ? 'YES (Locked)' : 'NO' },
              ]
            : []
        }
        loading={invLoading}
        elapsedSeconds={invElapsed}
        error={invError}
        onRetry={invTarget ? () => runColumnInvestigation(invTarget) : undefined}
        analysis={invAnalysis}
        footer={<button type="button" className="btn sec" onClick={() => setInvTarget(null)}>Close</button>}
      />

      {/* Classification Evidence & Review Modal */}
      <Modal
        open={Boolean(detailModal)}
        onClose={() => setDetailModal(null)}
        title={
          detailModal?.classification
            ? `${detailModal.classification.tableName}.${detailModal.classification.columnName}`
            : 'Column Classification'
        }
        subtitle="Aggregate detection evidence only — raw database records are never stored or transmitted."
        maxWidth={620}
      >
        {detailModal?.classification && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <MaskBadge mode={detailModal.classification.currentClassification} />
              <MaskBadge mode={detailModal.classification.reviewStatus} />
              <MaskBadge mode={detailModal.classification.confidenceLevel} />
              <span className="tech badge-neutral">Score: {detailModal.classification.confidenceScore}</span>
            </div>

            {detailModal.detectionEvidence ? (
              <div style={{ padding: 12, background: '#F8FAFC', borderRadius: 8, border: '1px solid #E3E8EF', fontSize: 13 }}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>Aggregate Evidence Summary</div>
                <div>
                  Samples checked: <b>{detailModal.detectionEvidence.sampleCount}</b> · Regex matches:{' '}
                  <b>{detailModal.detectionEvidence.regexMatchCount}</b> · Validated:{' '}
                  <b>{detailModal.detectionEvidence.validatedMatchCount}</b> (
                  {Math.round((detailModal.detectionEvidence.matchRatio || 0) * 100)}%)
                </div>
                <div className="m" style={{ fontSize: 12, color: '#5F6B7E', marginTop: 4 }}>
                  Methods: {(detailModal.detectionEvidence.detectionMethods || []).join(', ')}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 13, color: '#5F6B7E' }}>
                No high-confidence PII evidence matched; quarantined by default until classified.
              </div>
            )}

            {canReview && (
              <form onSubmit={handleSubmitReview} style={{ borderTop: '1px solid #EEF1F6', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>Record Classification Review</div>
                <div className="ml-grid-1-1">
                  <div>
                    <label className="fl" htmlFor="rev-action">Decision Action</label>
                    <select
                      id="rev-action"
                      className="in sel-native"
                      value={reviewAction}
                      onChange={(e) => setReviewAction(e.target.value)}
                    >
                      <option value="APPROVE">APPROVE (Suggested classification)</option>
                      <option value="CHANGE">CHANGE (Override classification)</option>
                      <option value="REJECT">REJECT (Keep quarantined)</option>
                    </select>
                  </div>
                  {reviewAction === 'CHANGE' && (
                    <div>
                      <label className="fl" htmlFor="rev-cat">New Classification</label>
                      <select
                        id="rev-cat"
                        className="in sel-native"
                        value={reviewCategory}
                        onChange={(e) => setReviewCategory(e.target.value)}
                      >
                        {CLASSIFICATION_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <div>
                  <label className="fl" htmlFor="rev-reason">Mandatory Review Reason (min 3 chars)</label>
                  <textarea
                    id="rev-reason"
                    className="ta"
                    rows={2}
                    value={reviewReason}
                    onChange={(e) => setReviewReason(e.target.value)}
                    placeholder="Document compliance rationale for approving or changing this column..."
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                  <button type="button" className="btn sec" onClick={() => setDetailModal(null)}>Cancel</button>
                  <button type="submit" className="btn pri" disabled={submittingReview}>
                    {submittingReview ? 'Saving...' : 'Submit Review'}
                  </button>
                </div>
              </form>
            )}

            {historyList.length > 0 && (
              <div style={{ borderTop: '1px solid #EEF1F6', paddingTop: 12 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Review History</div>
                {historyList.map((h, i) => (
                  <div key={h.id || i} style={{ fontSize: 12.5, padding: '6px 0', borderTop: i === 0 ? 0 : '1px solid #EEF1F6' }}>
                    <b>{h.action}</b> → <span className="m">{h.newClassification}</span> by <b>{h.changedBy}</b> · {h.reason}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
