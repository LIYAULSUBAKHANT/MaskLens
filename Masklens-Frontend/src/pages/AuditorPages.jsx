import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext';
import { useToast } from '../context/ToastContext';
import { auditApi, extractApiError } from '../services/api';
import { MaskBadge } from '../components/ui/SharedUI';
import { DownloadIcon, SearchIcon } from '../components/Icons';

export function AccessHistoryPage() {
  const [events, setEvents] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    auditApi
      .listEvents({ limit: 50 })
      .then((res) => {
        if (!cancelled) setEvents(res?.data || []);
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err, 'Failed to load access history.').message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = events.filter((ev) => {
    const q = search.trim().toLowerCase();
    return (
      !q ||
      ev.action.toLowerCase().includes(q) ||
      ev.eventType.toLowerCase().includes(q) ||
      String(ev.resourceId || '')
        .toLowerCase()
        .includes(q)
    );
  });

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Access History</h1>
          <div className="ml-page-sub">
            Read-only history of SQL queries, inference blocks, policy checks, and access events.
          </div>
        </div>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div style={{ position: 'relative', maxWidth: 360 }}>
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
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search action, event type, or resource..."
          style={{ paddingLeft: 38 }}
        />
      </div>

      <div className="bx ml-table-scroll">
        <div style={{ minWidth: 680 }}>
          <div className="row rh" style={{ gridTemplateColumns: '.6fr 1fr 1.2fr 1.2fr .8fr 1fr' }}>
            <span>Seq</span>
            <span>Actor ID</span>
            <span>Action</span>
            <span>Resource</span>
            <span>Outcome</span>
            <span>When</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>Loading audit events...</div>
          ) : (
            filtered.map((ev) => (
              <div
                key={ev.id}
                className="row"
                style={{ gridTemplateColumns: '.6fr 1fr 1.2fr 1.2fr .8fr 1fr' }}
              >
                <Link to={`/audit/${ev.id}`} className="m">
                  #{ev.chainSeq}
                </Link>
                <span className="m">{ev.actorUserId ?? 'System'}</span>
                <span className="m" style={{ fontSize: 12.5 }}>
                  {ev.action}
                </span>
                <span className="m" style={{ fontSize: 12.5 }}>
                  {ev.resourceType}
                  {ev.resourceId ? `:${ev.resourceId}` : ''}
                </span>
                <span>
                  <MaskBadge mode={ev.outcome} />
                </span>
                <span style={{ color: '#5F6B7E', fontSize: 12 }}>
                  {new Date(ev.createdAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}

export function ComplianceReportsPage() {
  const { reports, setReports } = useAppState();
  const { showToast } = useToast();
  const [reportTitle, setReportTitle] = useState('Monthly RBI Masking & Hash-Chain Attestation');
  const [period, setPeriod] = useState('Dec 2026');
  const [verifying, setVerifying] = useState(false);

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!reportTitle.trim()) return;
    setVerifying(true);
    try {
      const chain = await auditApi.verifyChain();
      const rand = new Uint32Array(1);
      window.crypto.getRandomValues(rand);
      const created = {
        id: `RPT-2026-${20 + (rand[0] % 70)}`,
        title: `${reportTitle.trim()} (Chain ${chain.status} · ${chain.totalEvents} events)`,
        period,
        generated: 'Verified just now',
        status: chain.status === 'VALID' ? 'Ready' : 'Flagged',
        size: 'JSON Snapshot',
      };
      setReports((prev) => [created, ...prev]);
      showToast(`Attestation snapshot recorded: Audit chain ${chain.status}`);
    } catch (err) {
      showToast(extractApiError(err, 'Audit verification check failed.').message, {
        type: 'error',
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Compliance Reports</h1>
          <div className="ml-page-sub">
            Verify live SHA-256 audit chain integrity and maintain local attestation summaries.
          </div>
        </div>
      </div>

      <div className="ml-grid-24-1">
        <div className="bx ml-table-scroll">
          <div className="hd" style={{ paddingBottom: 12 }}>
            <h2 className="t">Attestation Reports</h2>
          </div>
          <div style={{ minWidth: 560 }}>
            <div className="row rh" style={{ gridTemplateColumns: '.9fr 1.8fr .8fr .8fr 110px' }}>
              <span>ID</span>
              <span>Title</span>
              <span>Period</span>
              <span>Generated</span>
              <span>Export</span>
            </div>
            {reports.map((r) => (
              <div
                key={r.id}
                className="row"
                style={{ gridTemplateColumns: '.9fr 1.8fr .8fr .8fr 110px' }}
              >
                <span className="m" style={{ fontWeight: 600 }}>
                  {r.id}
                </span>
                <span style={{ fontWeight: 500 }}>{r.title}</span>
                <span>{r.period}</span>
                <span style={{ color: '#5F6B7E' }}>{r.generated}</span>
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                  onClick={() => showToast(`Downloaded summary for ${r.id}`)}
                >
                  <DownloadIcon size={14} />
                  <span>{r.size}</span>
                </button>
              </div>
            ))}
          </div>
        </div>

        <form
          onSubmit={handleGenerate}
          className="bx"
          style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <h2 className="t">Verify &amp; record attestation</h2>
          <div>
            <label className="fl" htmlFor="rpt-title">
              Report title
            </label>
            <input
              id="rpt-title"
              className="in"
              value={reportTitle}
              onChange={(e) => setReportTitle(e.target.value)}
            />
          </div>
          <div>
            <label className="fl" htmlFor="rpt-per">
              Period
            </label>
            <select
              id="rpt-per"
              className="in sel-native"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              <option value="Dec 2026">Dec 2026</option>
              <option value="Q4 2026">Q4 2026</option>
              <option value="FY 2026">FY 2026</option>
            </select>
          </div>
          <button type="submit" className="btn pri" disabled={verifying}>
            {verifying ? 'Verifying chain...' : 'Verify chain & create'}
          </button>
        </form>
      </div>
    </>
  );
}
