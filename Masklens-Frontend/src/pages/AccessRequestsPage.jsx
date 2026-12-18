import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { accessRequestApi, classificationApi, extractApiError } from '../services/api';
import { ACTION_CAPABILITIES } from '../permissions/rbac';
import { MaskBadge, Modal } from '../components/ui/SharedUI';
import { PlusIcon } from '../components/Icons';

function unwrapRequestRecord(item) {
  return item?.request ?? item;
}

export default function AccessRequestsPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();

  const [items, setItems] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Submit new request modal
  const [createOpen, setCreateOpen] = useState(false);
  const [eligibleCols, setEligibleCols] = useState([]);
  const [sourceId, setSourceId] = useState('saffron_bank');
  const [tableName, setTableName] = useState('customers');
  const [columnName, setColumnName] = useState('cust_nm');
  const [requestedLevel, setRequestedLevel] = useState('MASK');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [justification, setJustification] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Decision modal (Approve / Reject / Revoke)
  const [decisionTarget, setDecisionTarget] = useState(null); // { detail, action }
  const [decisionReason, setDecisionReason] = useState('');
  const [approvedLevel, setApprovedLevel] = useState('MASK');
  const [approvedDuration, setApprovedDuration] = useState(60);

  const canApprove = ACTION_CAPABILITIES.canApproveAccessRequests(currentUser);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await accessRequestApi.list(statusFilter ? { status: statusFilter } : {});
      setItems(list);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load access requests.').message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const openCreateModal = async () => {
    setCreateOpen(true);
    try {
      const cols = await classificationApi.listResults();
      const nonQuarantined = cols.filter((c) => !c.isQuarantined);
      setEligibleCols(nonQuarantined);
      if (nonQuarantined.length > 0) {
        setSourceId(nonQuarantined[0].connectionId);
        setTableName(nonQuarantined[0].tableName);
        setColumnName(nonQuarantined[0].columnName);
      }
    } catch {
      // ignore if POLICY_VIEW not granted; user can type table/column
    }
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!tableName.trim() || !columnName.trim() || justification.trim().length < 5) {
      showToast('Table, column, and >=5 char justification are required.', { type: 'error' });
      return;
    }
    setSubmitting(true);
    try {
      await accessRequestApi.create({
        connectionId: sourceId,
        tableName: tableName.trim(),
        columnName: columnName.trim(),
        requestedAccessLevel: requestedLevel,
        justification: justification.trim(),
        requestedDurationMinutes: Number(durationMinutes) || 60,
      });
      showToast('Access request submitted.');
      setCreateOpen(false);
      setJustification('');
      await loadRequests();
    } catch (err) {
      showToast(extractApiError(err, 'Access request failed.').message, { type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecisionSubmit = async (e) => {
    e.preventDefault();
    if (!decisionTarget) return;
    const { detail, action } = decisionTarget;
    const reqRec = unwrapRequestRecord(detail);
    if (!reqRec) return;
    if (decisionReason.trim().length < 3) {
      showToast('Decision reason (at least 3 characters) is required.', { type: 'error' });
      return;
    }

    setSubmitting(true);
    try {
      if (action === 'APPROVE') {
        await accessRequestApi.approve(reqRec.id, {
          approvalReason: decisionReason.trim(),
          approvedAccessLevel: approvedLevel,
          approvedDurationMinutes: Number(approvedDuration) || reqRec.requestedDurationMinutes,
          approvedScope: {
            tableName: reqRec.tableName,
            columnName: reqRec.columnName,
          },
        });
        showToast(`Approved access request #${reqRec.id}`);
      } else if (action === 'REJECT') {
        await accessRequestApi.reject(reqRec.id, decisionReason.trim());
        showToast(`Rejected access request #${reqRec.id}`);
      } else if (action === 'REVOKE') {
        await accessRequestApi.revoke(reqRec.id, decisionReason.trim());
        showToast(`Revoked temporary grant #${reqRec.id}`);
      }
      setDecisionTarget(null);
      setDecisionReason('');
      await loadRequests();
    } catch (err) {
      showToast(extractApiError(err, 'Decision failed.').message, { type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Access Requests &amp; Temporary Grants</h1>
          <div className="ml-page-sub">
            Request time-limited access to approved columns or review pending grants. Self-approval, quarantined bypass, and DENY override are blocked by the backend.
          </div>
        </div>
        <button type="button" className="btn pri" onClick={openCreateModal}>
          <PlusIcon size={15} />
          <span>New access request</span>
        </button>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <select
          className="sel-native"
          aria-label="Filter status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="">All statuses</option>
          {['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED'].map((st) => (
            <option key={st} value={st}>{st}</option>
          ))}
        </select>
        <button type="button" className="btn sec" onClick={loadRequests} disabled={loading}>
          Refresh
        </button>
      </div>

      <div className="bx ml-table-scroll">
        <div style={{ minWidth: 780 }}>
          <div className="row rh" style={{ gridTemplateColumns: '.6fr 1.3fr .8fr .8fr 1.4fr .8fr 170px' }}>
            <span>ID</span><span>Target Column</span><span>Level</span><span>Duration</span><span>Justification</span><span>Status</span><span>Actions</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>Loading access requests...</div>
          ) : items.length === 0 ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>No access requests found.</div>
          ) : (
            items.map((detail) => {
              const r = unwrapRequestRecord(detail);
              if (!r) return null;
              const isSelf = r.requesterUserId === currentUser.userId;
              const activeGrant = detail?.grant ? detail.grant.status === 'ACTIVE' : r.status === 'APPROVED';
              return (
                <div key={r.id} className="row" style={{ gridTemplateColumns: '.6fr 1.3fr .8fr .8fr 1.4fr .8fr 170px' }}>
                  <span className="m" style={{ fontWeight: 700 }}>#{r.id}</span>
                  <div>
                    <div className="m" style={{ fontWeight: 600 }}>{r.tableName}.{r.columnName}</div>
                    <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>
                      {r.connectionId || r.sourceId} · User #{r.requesterUserId}
                    </div>
                  </div>
                  <span><MaskBadge mode={r.requestedAccessLevel} /></span>
                  <span>{r.requestedDurationMinutes} min</span>
                  <span style={{ fontSize: 13 }}>{r.justification}</span>
                  <span>
                    <MaskBadge mode={r.status} />
                  </span>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {canApprove && r.status === 'PENDING' && !isSelf && (
                      <>
                        <button
                          type="button"
                          className="btn pri"
                          style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                          onClick={() => {
                            setApprovedLevel(r.requestedAccessLevel);
                            setApprovedDuration(r.requestedDurationMinutes);
                            setDecisionReason('Approved for scoped business purpose');
                            setDecisionTarget({ detail, action: 'APPROVE' });
                          }}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn sec"
                          style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                          onClick={() => {
                            setDecisionReason('Insufficient justification');
                            setDecisionTarget({ detail, action: 'REJECT' });
                          }}
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {canApprove && activeGrant && (
                      <button
                        type="button"
                        className="btn sec"
                        style={{ height: 30, padding: '0 10px', fontSize: 12, color: '#B42318' }}
                        onClick={() => {
                          setDecisionReason('Administrative revocation');
                          setDecisionTarget({ detail, action: 'REVOKE' });
                        }}
                      >
                        Revoke
                      </button>
                    )}
                    {isSelf && r.status === 'PENDING' && (
                      <span style={{ fontSize: 11.5, color: '#5F6B7E' }}>Self-approval blocked</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Create Access Request Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Submit Temporary Access Request"
        subtitle="Approvers can grant time-bounded ALLOW or MASK scope; quarantined columns remain ineligible."
      >
        <form onSubmit={handleCreateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {eligibleCols.length > 0 && (
            <div>
              <label className="fl" htmlFor="ar-pick">Quick-pick Approved Column</label>
              <select
                id="ar-pick"
                className="in sel-native m"
                onChange={(e) => {
                  const chosen = eligibleCols.find((c) => String(c.id) === e.target.value);
                  if (chosen) {
                    setSourceId(chosen.connectionId);
                    setTableName(chosen.tableName);
                    setColumnName(chosen.columnName);
                  }
                }}
              >
                {eligibleCols.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.connectionId}] {c.tableName}.{c.columnName} ({c.currentClassification})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="ar-tbl">Table</label>
              <input id="ar-tbl" className="in m" value={tableName} onChange={(e) => setTableName(e.target.value)} />
            </div>
            <div>
              <label className="fl" htmlFor="ar-col">Column</label>
              <input id="ar-col" className="in m" value={columnName} onChange={(e) => setColumnName(e.target.value)} />
            </div>
          </div>
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="ar-lvl">Requested Level</label>
              <select id="ar-lvl" className="in sel-native" value={requestedLevel} onChange={(e) => setRequestedLevel(e.target.value)}>
                <option value="MASK">MASK</option>
                <option value="ALLOW">ALLOW</option>
              </select>
            </div>
            <div>
              <label className="fl" htmlFor="ar-dur">Duration (5–1440 min)</label>
              <input id="ar-dur" type="number" min={5} max={1440} className="in" value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="fl" htmlFor="ar-just">Business Justification</label>
            <textarea id="ar-just" className="ta" rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} placeholder="Explain analytical or operational need..." />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn sec" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn pri" disabled={submitting}>{submitting ? 'Submitting...' : 'Submit request'}</button>
          </div>
        </form>
      </Modal>

      {/* Approve / Reject / Revoke Modal */}
      <Modal
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        title={
          decisionTarget
            ? `${decisionTarget.action} Request #${unwrapRequestRecord(decisionTarget.detail).id}`
            : 'Access Decision'
        }
        subtitle={
          decisionTarget
            ? `Target: ${unwrapRequestRecord(decisionTarget.detail).tableName}.${unwrapRequestRecord(decisionTarget.detail).columnName}`
            : ''
        }
      >
        {decisionTarget && (
          <form onSubmit={handleDecisionSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {decisionTarget.action === 'APPROVE' && (
              <div className="ml-grid-1-1">
                <div>
                  <label className="fl" htmlFor="dec-lvl">Approved Level</label>
                  <select id="dec-lvl" className="in sel-native" value={approvedLevel} onChange={(e) => setApprovedLevel(e.target.value)}>
                    <option value="MASK">MASK</option>
                    <option value="ALLOW">ALLOW</option>
                  </select>
                </div>
                <div>
                  <label className="fl" htmlFor="dec-dur">Approved Minutes</label>
                  <input id="dec-dur" type="number" min={5} max={1440} className="in" value={approvedDuration} onChange={(e) => setApprovedDuration(e.target.value)} />
                </div>
              </div>
            )}
            <div>
              <label className="fl" htmlFor="dec-reason">Mandatory Reason</label>
              <textarea id="dec-reason" className="ta" rows={3} value={decisionReason} onChange={(e) => setDecisionReason(e.target.value)} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn sec" onClick={() => setDecisionTarget(null)}>Cancel</button>
              <button type="submit" className="btn pri" disabled={submitting}>{submitting ? 'Applying...' : `Confirm ${decisionTarget.action}`}</button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
