import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { hasPermission } from '../permissions/rbac';
import { accessRequestApi, auditApi, extractApiError, sentinelApi } from '../services/api';
import { MaskBadge } from '../components/ui/SharedUI';
import InvestigationPanel, {
  formatSentinelErrorMessage,
  useElapsedSeconds,
} from '../components/privacy/InvestigationPanel';

export default function SecurityMonitoringPage() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const canVerifyAudit = hasPermission(currentUser, 'AUDIT_VERIFY');
  const canInvestigate = hasPermission(currentUser, 'POLICY_VIEW');

  const [rejectedEvents, setRejectedEvents] = useState([]);
  const [inferenceEvents, setInferenceEvents] = useState([]);
  const [pendingReqs, setPendingReqs] = useState(0);
  const [chainStatus, setChainStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [invEvent, setInvEvent] = useState(null);
  const [invLoading, setInvLoading] = useState(false);
  const [invError, setInvError] = useState('');
  const [invAnalysis, setInvAnalysis] = useState(null);
  const invElapsed = useElapsedSeconds(invLoading);

  const investigateEvent = async (ev) => {
    setInvEvent(ev);
    setInvLoading(true);
    setInvError('');
    setInvAnalysis(null);
    const connId = ev?.metadata?.connectionId || 'saffron_bank';
    try {
      const res = await sentinelApi.analyze({
        connectionId: connId,
        focusTable: ev?.metadata?.tableName || undefined,
      });
      setInvAnalysis(res);
    } catch (err) {
      setInvError(formatSentinelErrorMessage(err));
    } finally {
      setInvLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const [rejRes, infRes, reqRes, verifyRes] = await Promise.allSettled([
          auditApi.listEvents({ outcome: 'REJECTED', limit: 15 }),
          auditApi.listEvents({ eventType: 'INFERENCE_PROTECTION', limit: 15 }),
          accessRequestApi.list({ status: 'PENDING' }),
          canVerifyAudit ? auditApi.verifyChain() : Promise.resolve(null),
        ]);

        if (cancelled) return;
        setRejectedEvents(rejRes.status === 'fulfilled' ? rejRes.value?.data || [] : []);
        setInferenceEvents(infRes.status === 'fulfilled' ? infRes.value?.data || [] : []);
        setPendingReqs(reqRes.status === 'fulfilled' ? (reqRes.value || []).length : 0);
        setChainStatus(verifyRes.status === 'fulfilled' ? verifyRes.value : null);
        if (rejRes.status === 'rejected' && infRes.status === 'rejected') {
          setError(extractApiError(rejRes.reason, 'Failed to load security telemetry.').message);
        }
      } catch (err) {
        if (!cancelled)
          setError(extractApiError(err, 'Failed to load security telemetry.').message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load().catch((err) => {
      if (!cancelled) {
        setError(extractApiError(err, 'Failed to load security telemetry.').message);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canVerifyAudit]);

  const combinedAlerts = Array.from(
    new Map(
      [...inferenceEvents, ...rejectedEvents].map((ev) => [ev.id ?? `seq-${ev.chainSeq}`, ev])
    ).values()
  )
    .sort((a, b) => b.chainSeq - a.chainSeq)
    .slice(0, 12);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Security Monitoring</h1>
          <div className="ml-page-sub">
            Live backend stream of SQL inference blocks, policy rejections, pending access grants,
            and audit integrity.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn sec" onClick={() => navigate('/audit')}>
            Open Audit &amp; Verification
          </button>
          <button type="button" className="btn pri" onClick={() => navigate('/access-requests')}>
            Access requests ({pendingReqs})
          </button>
        </div>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div className="bx ml-kpi-4">
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Inference Blocks</div>
          <div style={{ fontSize: 28, fontWeight: 600, marginTop: 4, color: '#B42318' }}>
            {inferenceEvents.length}
          </div>
          <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 2 }}>
            Recent INFERENCE_PROTECTION events
          </div>
        </div>
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Rejected Requests</div>
          <div style={{ fontSize: 28, fontWeight: 600, marginTop: 4 }}>{rejectedEvents.length}</div>
          <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 2 }}>Outcome = REJECTED</div>
        </div>
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Audit Chain Status</div>
          <div
            style={{
              fontSize: 24,
              fontWeight: 700,
              marginTop: 6,
              color: chainStatus?.status === 'VALID' ? '#0F6A43' : '#B42318',
            }}
          >
            {chainStatus?.status || '—'}
          </div>
          <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 2 }}>
            {chainStatus ? `${chainStatus.totalEvents} total events` : ''}
          </div>
        </div>
        <div style={{ padding: '18px 22px' }}>
          <div className="lb">Pending Access Requests</div>
          <div style={{ fontSize: 28, fontWeight: 600, marginTop: 4 }}>{pendingReqs}</div>
          <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 2 }}>
            <Link to="/access-requests">Review queue</Link>
          </div>
        </div>
      </div>

      <div className="bx ml-table-scroll">
        <div className="hd" style={{ paddingBottom: 12 }}>
          <h2 className="t">Recent Blocked &amp; Inference Events</h2>
          <Link to="/audit">Open full trail</Link>
        </div>
        <div style={{ minWidth: 760 }}>
          <div
            className="row rh"
            style={{ gridTemplateColumns: '.6fr 1.1fr 1.1fr .8fr 1fr 150px' }}
          >
            <span>Seq</span>
            <span>Action</span>
            <span>Reason Code</span>
            <span>Outcome</span>
            <span>When</span>
            <span>Investigate</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>
              Loading live security alerts...
            </div>
          ) : combinedAlerts.length === 0 ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>
              No recent security rejections or inference blocks.
            </div>
          ) : (
            combinedAlerts.map((ev) => (
              <div
                key={ev.id}
                className="row"
                style={{ gridTemplateColumns: '.6fr 1.1fr 1.1fr .8fr 1fr 150px' }}
              >
                <Link to={`/audit/${ev.id}`} className="m" style={{ fontWeight: 600 }}>
                  #{ev.chainSeq}
                </Link>
                <span className="m" style={{ fontSize: 12.5 }}>
                  {ev.action}
                </span>
                <span className="m" style={{ fontSize: 12.5, color: '#B42318' }}>
                  {ev.reasonCode || '—'}
                </span>
                <span>
                  <MaskBadge mode={ev.outcome} />
                </span>
                <span style={{ fontSize: 12, color: '#5F6B7E' }}>
                  {new Date(ev.createdAt).toLocaleString()}
                </span>
                <span>
                  {canInvestigate ? (
                    <button
                      type="button"
                      className="btn sec"
                      style={{ height: 28, padding: '0 8px', fontSize: 11.5 }}
                      onClick={() => investigateEvent(ev)}
                    >
                      Investigate
                    </button>
                  ) : (
                    <span style={{ fontSize: 11.5, color: '#98A2B3' }}>Scoped</span>
                  )}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      <InvestigationPanel
        open={Boolean(invEvent)}
        onClose={() => setInvEvent(null)}
        title={
          invEvent
            ? `Investigate Event #${invEvent.chainSeq}: ${invEvent.action}`
            : 'Incident Investigation'
        }
        subtitle="A rejected query does not necessarily indicate a malicious attack. Review verified facts alongside AI interpretation."
        verifiedFacts={
          invEvent
            ? [
                { label: 'Event ID / Seq', value: `#${invEvent.chainSeq} (id:${invEvent.id})` },
                { label: 'Event Type', value: invEvent.eventType },
                { label: 'Reason Code', value: invEvent.reasonCode || '—' },
                { label: 'Outcome', value: invEvent.outcome },
                { label: 'Datasource', value: invEvent.metadata?.connectionId || 'saffron_bank' },
                { label: 'Timestamp', value: new Date(invEvent.createdAt).toLocaleString() },
              ]
            : []
        }
        loading={invLoading}
        elapsedSeconds={invElapsed}
        error={invError}
        onRetry={invEvent ? () => investigateEvent(invEvent) : undefined}
        analysis={invAnalysis}
        footer={
          invEvent ? (
            <>
              <Link to={`/audit/${invEvent.id}`} className="btn sec">
                Open Audit Record
              </Link>
              <button type="button" className="btn pri" onClick={() => setInvEvent(null)}>
                Close
              </button>
            </>
          ) : null
        }
      />
    </>
  );
}
