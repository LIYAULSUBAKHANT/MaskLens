import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { auditApi, extractApiError } from '../services/api';
import { MaskBadge, Pagination } from '../components/ui/SharedUI';
import { ArrowLeftIcon, CheckIcon, AlertTriangleIcon } from '../components/Icons';

export default function AuditPage({ mode = 'main' }) {
  const { id } = useParams();
  const navigate = useNavigate();

  const [events, setEvents] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [eventType, setEventType] = useState('');
  const [outcome, setOutcome] = useState('');
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState(null);
  const [detailEvent, setDetailEvent] = useState(null);
  const [error, setError] = useState('');

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await auditApi.listEvents({
        page,
        limit: pageSize,
        eventType: eventType || undefined,
        outcome: outcome || undefined,
      });
      setEvents(res?.data || []);
      setTotal(res?.total ?? (res?.data || []).length);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load audit events.').message);
    } finally {
      setLoading(false);
    }
  }, [page, eventType, outcome]);

  useEffect(() => {
    if (mode === 'detail' && id) {
      let cancelled = false;
      auditApi
        .getEvent(id)
        .then((ev) => {
          if (!cancelled) setDetailEvent(ev);
        })
        .catch((err) => {
          if (!cancelled) setError(extractApiError(err, 'Audit event not found.').message);
        });
      return () => {
        cancelled = true;
      };
    }
    loadEvents();
    return undefined;
  }, [mode, id, loadEvents]);

  const handleVerifyChain = async () => {
    setVerifying(true);
    setError('');
    try {
      const res = await auditApi.verifyChain();
      setVerifyResult(res);
    } catch (err) {
      setError(extractApiError(err, 'Audit chain verification failed.').message);
    } finally {
      setVerifying(false);
    }
  };

  if (mode === 'detail') {
    return (
      <>
        <div>
          <button
            type="button"
            className="btn sec"
            style={{ height: 34, padding: '0 12px' }}
            onClick={() => navigate('/audit')}
          >
            <ArrowLeftIcon size={15} />
            <span>Back to Audit Trail</span>
          </button>
        </div>

        {error && (
          <div className="ml-banner-red">
            <span>{error}</span>
          </div>
        )}

        {detailEvent && (
          <div className="bx" style={{ padding: '24px 26px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div className="lb">Audit Event #{detailEvent.id} · Chain Seq #{detailEvent.chainSeq}</div>
                <h1 className="ml-page-title m" style={{ marginTop: 4 }}>{detailEvent.action}</h1>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <MaskBadge mode={detailEvent.eventType} />
                <MaskBadge mode={detailEvent.outcome} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              <div style={{ padding: 12, border: '1px solid #E3E8EF', borderRadius: 8 }}>
                <div className="lb">Event UUID</div>
                <div className="m" style={{ fontSize: 12.5, marginTop: 4, wordBreak: 'break-all' }}>{detailEvent.eventId}</div>
              </div>
              <div style={{ padding: 12, border: '1px solid #E3E8EF', borderRadius: 8 }}>
                <div className="lb">Actor User ID</div>
                <div className="m" style={{ fontSize: 13.5, marginTop: 4 }}>{detailEvent.actorUserId ?? 'System / Unauthenticated'}</div>
              </div>
              <div style={{ padding: 12, border: '1px solid #E3E8EF', borderRadius: 8 }}>
                <div className="lb">Resource</div>
                <div className="m" style={{ fontSize: 13.5, marginTop: 4 }}>{detailEvent.resourceType} / {detailEvent.resourceId || '—'}</div>
              </div>
              <div style={{ padding: 12, border: '1px solid #E3E8EF', borderRadius: 8 }}>
                <div className="lb">Timestamp</div>
                <div className="m" style={{ fontSize: 12.5, marginTop: 4 }}>{detailEvent.createdAt}</div>
              </div>
            </div>

            <div style={{ padding: 14, background: '#F8FAFC', borderRadius: 8, border: '1px solid #E3E8EF' }}>
              <div className="lb">Cryptographic Hash Chain (v{detailEvent.chainVersion})</div>
              <div className="m" style={{ fontSize: 12, marginTop: 6, wordBreak: 'break-all' }}>
                <b>Previous Hash:</b> {detailEvent.previousHash}
              </div>
              <div className="m" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>
                <b>Event Hash:</b> {detailEvent.eventHash}
              </div>
            </div>

            <div style={{ padding: 14, background: '#F8FAFC', borderRadius: 8, border: '1px solid #E3E8EF' }}>
              <div className="lb">Sanitized Event Metadata</div>
              <pre className="m" style={{ margin: '8px 0 0', fontSize: 12, whiteSpace: 'pre-wrap' }}>
                {JSON.stringify(detailEvent.metadata || {}, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Audit &amp; Hash-Chain Verification</h1>
          <div className="ml-page-sub">
            Tamper-evident SHA-256 hash-chained audit trail across authentication, RBAC, policies, SQL gateway queries, and inference blocks.
          </div>
        </div>
        <button type="button" className="btn pri" disabled={verifying} onClick={handleVerifyChain}>
          {verifying ? 'Verifying SHA-256 chain...' : 'Verify SHA-256 chain'}
        </button>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      {verifyResult && (
        <div
          className={verifyResult.status === 'VALID' || verifyResult.status === 'EMPTY' ? 'ml-banner-green' : 'ml-banner-red'}
          style={{ flexDirection: 'column', gap: 6, alignItems: 'stretch' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
              {verifyResult.status === 'VALID' ? <CheckIcon size={17} /> : <AlertTriangleIcon size={17} />}
              <span>Chain Status: {verifyResult.status} ({verifyResult.totalEvents} events verified)</span>
            </div>
            <span className="m" style={{ fontSize: 12 }}>
              Head Seq #{verifyResult.headSequence} · v{verifyResult.chainVersion}
            </span>
          </div>
          <div style={{ fontSize: 13 }}>{verifyResult.message}</div>
          <div className="m" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
            Head Hash: {verifyResult.headHash}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <select
          className="sel-native"
          aria-label="Filter event type"
          value={eventType}
          onChange={(e) => {
            setEventType(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All event types</option>
          {['AUTH', 'RBAC', 'CLASSIFICATION', 'POLICY', 'QUERY', 'INFERENCE_PROTECTION', 'AUDIT'].map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select
          className="sel-native"
          aria-label="Filter outcome"
          value={outcome}
          onChange={(e) => {
            setOutcome(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All outcomes</option>
          {['SUCCESS', 'FAILURE', 'REJECTED', 'ALLOW', 'DENY', 'VALID'].map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
        <button type="button" className="btn sec" onClick={loadEvents} disabled={loading}>
          Refresh
        </button>
      </div>

      <div className="bx ml-table-scroll">
        <div style={{ minWidth: 780 }}>
          <div className="row rh" style={{ gridTemplateColumns: '.7fr .9fr 1.4fr 1.1fr .8fr 1fr' }}>
            <span>Seq / ID</span><span>Event Type</span><span>Action</span><span>Resource</span><span>Outcome</span><span>Timestamp</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>Loading tamper-evident audit logs...</div>
          ) : events.length === 0 ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>No audit events match your filter criteria.</div>
          ) : (
            events.map((ev) => (
              <div key={ev.id} className="row" style={{ gridTemplateColumns: '.7fr .9fr 1.4fr 1.1fr .8fr 1fr' }}>
                <Link to={`/audit/${ev.id}`} className="m" style={{ fontWeight: 600 }}>
                  #{ev.chainSeq}
                </Link>
                <span><MaskBadge mode={ev.eventType} /></span>
                <span className="m" style={{ fontSize: 12.5, fontWeight: 600 }}>{ev.action}</span>
                <span className="m" style={{ fontSize: 12 }}>{ev.resourceType}{ev.resourceId ? `:${ev.resourceId}` : ''}</span>
                <span><MaskBadge mode={ev.outcome} /></span>
                <span style={{ fontSize: 12, color: '#5F6B7E' }}>{new Date(ev.createdAt).toLocaleString()}</span>
              </div>
            ))
          )}
        </div>
        <Pagination total={total} page={page} pageSize={pageSize} onPageChange={setPage} />
      </div>
    </>
  );
}
