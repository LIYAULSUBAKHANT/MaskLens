import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { accessRequestApi, auditApi, extractApiError } from '../services/api';
import { MaskBadge } from '../components/ui/SharedUI';

export default function SecurityMonitoringPage() {
  const navigate = useNavigate();

  const [rejectedEvents, setRejectedEvents] = useState([]);
  const [inferenceEvents, setInferenceEvents] = useState([]);
  const [pendingReqs, setPendingReqs] = useState(0);
  const [chainStatus, setChainStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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
          auditApi.verifyChain(),
        ]);

        if (cancelled) return;
        setRejectedEvents(rejRes.status === 'fulfilled' ? rejRes.value?.data || [] : []);
        setInferenceEvents(infRes.status === 'fulfilled' ? infRes.value?.data || [] : []);
        setPendingReqs(reqRes.status === 'fulfilled' ? (reqRes.value || []).length : 0);
        setChainStatus(verifyRes.status === 'fulfilled' ? verifyRes.value : null);
      } catch (err) {
        if (!cancelled) setError(extractApiError(err, 'Failed to load security telemetry.').message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const combinedAlerts = [...inferenceEvents, ...rejectedEvents]
    .sort((a, b) => b.chainSeq - a.chainSeq)
    .slice(0, 12);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Security Monitoring</h1>
          <div className="ml-page-sub">
            Live backend stream of SQL inference blocks, policy rejections, pending access grants, and audit integrity.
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
          <div style={{ fontSize: 28, fontWeight: 600, marginTop: 4, color: '#B42318' }}>{inferenceEvents.length}</div>
          <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 2 }}>Recent INFERENCE_PROTECTION events</div>
        </div>
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Rejected Requests</div>
          <div style={{ fontSize: 28, fontWeight: 600, marginTop: 4 }}>{rejectedEvents.length}</div>
          <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 2 }}>Outcome = REJECTED</div>
        </div>
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Audit Chain Status</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6, color: chainStatus?.status === 'VALID' ? '#0F6A43' : '#B42318' }}>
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
        <div style={{ minWidth: 640 }}>
          <div className="row rh" style={{ gridTemplateColumns: '.7fr 1.2fr 1.2fr .9fr 1fr' }}>
            <span>Seq</span><span>Action</span><span>Reason Code</span><span>Outcome</span><span>When</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>Loading live security alerts...</div>
          ) : combinedAlerts.length === 0 ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>No recent security rejections or inference blocks.</div>
          ) : (
            combinedAlerts.map((ev) => (
              <div key={ev.id} className="row" style={{ gridTemplateColumns: '.7fr 1.2fr 1.2fr .9fr 1fr' }}>
                <Link to={`/audit/${ev.id}`} className="m" style={{ fontWeight: 600 }}>#{ev.chainSeq}</Link>
                <span className="m" style={{ fontSize: 12.5 }}>{ev.action}</span>
                <span className="m" style={{ fontSize: 12.5, color: '#B42318' }}>{ev.reasonCode || '—'}</span>
                <span><MaskBadge mode={ev.outcome} /></span>
                <span style={{ fontSize: 12, color: '#5F6B7E' }}>{new Date(ev.createdAt).toLocaleString()}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}
