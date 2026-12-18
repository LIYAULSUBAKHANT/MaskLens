import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatEngineLabel, loadDatasourceOptions, nerApi, sentinelApi } from '../services/api';
import { ACTION_CAPABILITIES, hasPermission } from '../permissions/rbac';
import { MaskBadge, Modal, StatusDot } from '../components/ui/SharedUI';
import {
  formatSentinelErrorMessage,
  useElapsedSeconds,
} from '../components/privacy/InvestigationPanel';

const ROLE_OPTIONS = ['ANALYST', 'SUPPORT', 'AUDITOR', 'DEVELOPER', 'SECURITY_OFFICER'];

/**
 * 1. /privacy-intelligence — Native Operational Hub
 */
export function PrivacyIntelligenceHubPage() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const canManageDs = ACTION_CAPABILITIES.canManageConnections(currentUser);

  const [sentinelHealth, setSentinelHealth] = useState(null);
  const [sentinelError, setSentinelError] = useState('');
  const [nerHealth, setNerHealth] = useState(null);
  const [nerError, setNerError] = useState('');
  const [drafts, setDrafts] = useState([]);
  const [connections, setConnections] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setSentinelError('');
    setNerError('');

    const [sRes, nRes, dRes, cRes] = await Promise.allSettled([
      sentinelApi.getHealth(),
      nerApi.getHealth(),
      sentinelApi.listDrafts(),
      loadDatasourceOptions({ canManageConnections: canManageDs }),
    ]);

    if (sRes.status === 'fulfilled') setSentinelHealth(sRes.value);
    else {
      setSentinelHealth(null);
      setSentinelError(formatSentinelErrorMessage(sRes.reason));
    }

    if (nRes.status === 'fulfilled') setNerHealth(nRes.value);
    else {
      setNerHealth(null);
      setNerError(formatSentinelErrorMessage(nRes.reason));
    }

    if (dRes.status === 'fulfilled') setDrafts(dRes.value || []);
    if (cRes.status === 'fulfilled') setConnections(cRes.value || []);
    setLoading(false);
  }, [canManageDs]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const pendingDrafts = drafts.filter((d) => d.status === 'PENDING_APPROVAL');
  const verifiedDrafts = drafts.filter((d) => d.status === 'APPROVED_AND_VERIFIED');

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Privacy Intelligence</h1>
          <div className="ml-page-sub">
            Metadata-only risk investigations, deterministic red-team verification, persisted
            defense approvals, and local spaCy NER text redaction.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn sec" onClick={loadStatus} disabled={loading}>
            {loading ? 'Refreshing...' : 'Refresh status'}
          </button>
          <button
            type="button"
            className="btn pri"
            onClick={() => navigate('/privacy-intelligence/investigations')}
          >
            Open Investigation Workspace
          </button>
        </div>
      </div>

      <div className="bx ml-kpi-4">
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">SentinelAI Runtime</div>
          <div style={{ marginTop: 8 }}>
            <StatusDot
              status={sentinelHealth?.available ? 'ok' : 'err'}
              label={
                loading ? 'Checking...' : sentinelHealth?.available ? 'Available' : 'Unavailable'
              }
            />
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 6 }}>
            {sentinelHealth?.selectedModel
              ? `Model: ${sentinelHealth.selectedModel}`
              : sentinelError || 'Health check pending'}
          </div>
        </div>

        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">NER Redaction Service</div>
          <div style={{ marginTop: 8 }}>
            <StatusDot
              status={nerHealth?.loaded ? 'ok' : 'err'}
              label={loading ? 'Checking...' : nerHealth?.loaded ? 'Healthy' : 'Unavailable'}
            />
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 6 }}>
            {nerHealth?.model ? `Model: ${nerHealth.model}` : nerError || 'Health check pending'}
          </div>
        </div>

        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Pending Approvals</div>
          <div style={{ fontSize: 28, fontWeight: 600, marginTop: 4 }}>{pendingDrafts.length}</div>
          <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 2 }}>
            <Link to="/privacy-intelligence/recommendations">Review recommendations</Link>
          </div>
        </div>

        <div style={{ padding: '18px 22px' }}>
          <div className="lb">Verified Remediations</div>
          <div style={{ fontSize: 28, fontWeight: 600, marginTop: 4 }}>{verifiedDrafts.length}</div>
          <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 2 }}>
            {drafts.length} total persisted drafts
          </div>
        </div>
      </div>

      <div className="bx ml-table-scroll">
        <div className="hd" style={{ paddingBottom: 12 }}>
          <h2 className="t">Operational Workflows</h2>
          <span style={{ fontSize: 12, color: '#5F6B7E' }}>
            {connections.length} allowlisted datasource(s)
          </span>
        </div>
        <div style={{ minWidth: 640 }}>
          <div className="row rh" style={{ gridTemplateColumns: '1.2fr 2fr 1fr 140px' }}>
            <span>Module</span>
            <span>Purpose</span>
            <span>Backend Source</span>
            <span>Open</span>
          </div>
          <div className="row" style={{ gridTemplateColumns: '1.2fr 2fr 1fr 140px' }}>
            <span style={{ fontWeight: 600 }}>Investigations</span>
            <span style={{ color: '#475467' }}>
              Run metadata-only privacy risk analysis, red-team scenario tests, and validation
              plans.
            </span>
            <span className="m" style={{ fontSize: 12 }}>
              /api/sentinel/*
            </span>
            <Link
              to="/privacy-intelligence/investigations"
              className="btn sec"
              style={{ height: 30, lineHeight: '30px', textAlign: 'center', fontSize: 12 }}
            >
              Open
            </Link>
          </div>
          <div className="row" style={{ gridTemplateColumns: '1.2fr 2fr 1fr 140px' }}>
            <span style={{ fontWeight: 600 }}>Recommendations</span>
            <span style={{ color: '#475467' }}>
              Review persisted defense drafts, simulation outcomes, replay verification, and Admin
              approvals.
            </span>
            <span className="m" style={{ fontSize: 12 }}>
              /api/sentinel/drafts
            </span>
            <Link
              to="/privacy-intelligence/recommendations"
              className="btn sec"
              style={{ height: 30, lineHeight: '30px', textAlign: 'center', fontSize: 12 }}
            >
              Open
            </Link>
          </div>
          <div className="row" style={{ gridTemplateColumns: '1.2fr 2fr 1fr 140px' }}>
            <span style={{ fontWeight: 600 }}>Text Redaction (NER)</span>
            <span style={{ color: '#475467' }}>
              Detect and redact sensitive entities in free-form text using local spaCy + checksum
              validators.
            </span>
            <span className="m" style={{ fontSize: 12 }}>
              /api/ner/redact
            </span>
            <Link
              to="/privacy-intelligence/redaction"
              className="btn sec"
              style={{ height: 30, lineHeight: '30px', textAlign: 'center', fontSize: 12 }}
            >
              Open
            </Link>
          </div>
        </div>
      </div>

      {pendingDrafts.length > 0 && (
        <div className="bx ml-table-scroll">
          <div className="hd" style={{ paddingBottom: 12 }}>
            <h2 className="t">Pending Defense Approvals ({pendingDrafts.length})</h2>
            <Link to="/privacy-intelligence/recommendations">Manage all</Link>
          </div>
          <div style={{ minWidth: 680 }}>
            <div className="row rh" style={{ gridTemplateColumns: '1fr 1.2fr .9fr 1fr .9fr' }}>
              <span>Datasource</span>
              <span>Target</span>
              <span>Role</span>
              <span>Proposed</span>
              <span>Status</span>
            </div>
            {pendingDrafts.slice(0, 5).map((d) => (
              <div
                key={d.id}
                className="row"
                style={{ gridTemplateColumns: '1fr 1.2fr .9fr 1fr .9fr' }}
              >
                <span className="m">{d.connectionId}</span>
                <span className="m" style={{ fontWeight: 600 }}>
                  {d.tableName}.{d.columnName}
                </span>
                <span>{d.roleName}</span>
                <span>
                  <MaskBadge mode={d.recommendedAccessType} />
                </span>
                <span>
                  <MaskBadge mode={d.status} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * 2. /privacy-intelligence/investigations — Structured Operational Investigation Workspace
 */
export function PrivacyInvestigationsPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const canManageDs = ACTION_CAPABILITIES.canManageConnections(currentUser);
  const canManagePolicy = ACTION_CAPABILITIES.canManagePolicies(currentUser);

  const [tab, setTab] = useState('risk');
  const [connections, setConnections] = useState([
    { connectionId: 'saffron_bank', type: 'sqlite' },
  ]);
  const [connectionId, setConnectionId] = useState('saffron_bank');
  const [focusTable, setFocusTable] = useState('customers');
  const [targetRole, setTargetRole] = useState('ANALYST');
  const [maxScenarios, setMaxScenarios] = useState(2);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [riskResult, setRiskResult] = useState(null);
  const [redTeamPlan, setRedTeamPlan] = useState(null);
  const [redTeamRun, setRedTeamRun] = useState(null);
  const [validationPlan, setValidationPlan] = useState(null);

  const elapsed = useElapsedSeconds(busy);

  useEffect(() => {
    loadDatasourceOptions({ canManageConnections: canManageDs })
      .then((opts) => {
        if (opts.length > 0) setConnections(opts);
      })
      .catch(() => {});
  }, [canManageDs]);

  const handleRunRisk = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const payload = {
        connectionId,
        ...(focusTable.trim() ? { focusTable: focusTable.trim() } : {}),
      };
      const res = await sentinelApi.analyze(payload);
      setRiskResult(res);
      showToast('Privacy risk analysis completed.');
    } catch (err) {
      setError(formatSentinelErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateRedTeam = async (e) => {
    e.preventDefault();
    if (busy || !canManagePolicy) return;
    setBusy(true);
    setError('');
    setRedTeamRun(null);
    try {
      const payload = {
        connectionId,
        targetRole,
        maxScenarios: Number(maxScenarios),
        ...(focusTable.trim() ? { focusTable: focusTable.trim() } : {}),
      };
      const res = await sentinelApi.generateRedTeam(payload);
      setRedTeamPlan(res);
      showToast('Red-team synthetic scenarios generated.');
    } catch (err) {
      setError(formatSentinelErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteRedTeam = async () => {
    if (busy || !canManagePolicy || !redTeamPlan?.result?.scenarios?.length) return;
    setBusy(true);
    setError('');
    try {
      const res = await sentinelApi.executeRedTeam({
        connectionId,
        targetRole,
        scenarios: redTeamPlan.result.scenarios,
      });
      setRedTeamRun(res);
      showToast('Synthetic sandbox execution completed.');
    } catch (err) {
      setError(formatSentinelErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleValidationPlan = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await sentinelApi.generateValidationPlan({
        connectionId,
        ...(focusTable.trim() ? { focusTable: focusTable.trim() } : {}),
      });
      setValidationPlan(res);
      showToast('Validation plan generated.');
    } catch (err) {
      setError(formatSentinelErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Privacy Investigations</h1>
          <div className="ml-page-sub">
            Structured security workflows backed by SentinelAI, allowlisted governance tools, and
            disposable synthetic sandboxes.
          </div>
        </div>
        <Link to="/privacy-intelligence/recommendations" className="btn sec">
          View Recommendations
        </Link>
      </div>

      <div className="ml-tabs">
        <button
          type="button"
          className={`ml-tab ${tab === 'risk' ? 'active' : ''}`}
          onClick={() => {
            setTab('risk');
            setError('');
          }}
        >
          Privacy Risk Analysis
        </button>
        {canManagePolicy && (
          <button
            type="button"
            className={`ml-tab ${tab === 'redteam' ? 'active' : ''}`}
            onClick={() => {
              setTab('redteam');
              setError('');
            }}
          >
            Red-Team Testing
          </button>
        )}
        <button
          type="button"
          className={`ml-tab ${tab === 'validation' ? 'active' : ''}`}
          onClick={() => {
            setTab('validation');
            setError('');
          }}
        >
          Validation Plan
        </button>
      </div>

      <div className="bx" style={{ padding: 20 }}>
        <form
          onSubmit={
            tab === 'risk'
              ? handleRunRisk
              : tab === 'redteam'
                ? handleGenerateRedTeam
                : handleValidationPlan
          }
          style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}
        >
          <div style={{ minWidth: 220 }}>
            <label className="fl" htmlFor="pi-conn">
              Datasource
            </label>
            <select
              id="pi-conn"
              className="sel-native"
              style={{ width: '100%' }}
              value={connectionId}
              onChange={(e) => setConnectionId(e.target.value)}
            >
              {connections.map((c) => (
                <option key={c.connectionId} value={c.connectionId}>
                  {c.connectionId} ({formatEngineLabel(c.type, c.connectionId)})
                </option>
              ))}
            </select>
          </div>
          <div style={{ minWidth: 180 }}>
            <label className="fl" htmlFor="pi-table">
              Focus Table (optional)
            </label>
            <input
              id="pi-table"
              className="in"
              value={focusTable}
              onChange={(e) => setFocusTable(e.target.value)}
              placeholder="e.g. customers"
            />
          </div>
          {tab === 'redteam' && (
            <>
              <div style={{ minWidth: 160 }}>
                <label className="fl" htmlFor="pi-role">
                  Target Role
                </label>
                <select
                  id="pi-role"
                  className="sel-native"
                  style={{ width: '100%' }}
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                >
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ width: 110 }}>
                <label className="fl" htmlFor="pi-max">
                  Max Cases
                </label>
                <input
                  id="pi-max"
                  type="number"
                  min={1}
                  max={5}
                  className="in"
                  value={maxScenarios}
                  onChange={(e) => setMaxScenarios(e.target.value)}
                />
              </div>
            </>
          )}
          <button type="submit" className="btn pri" disabled={busy}>
            {busy
              ? `Processing (${elapsed}s)...`
              : tab === 'risk'
                ? 'Run Risk Analysis'
                : tab === 'redteam'
                  ? 'Generate Scenarios'
                  : 'Generate Validation Plan'}
          </button>
        </form>
      </div>

      {busy && (
        <div role="status" className="ml-banner-info">
          <span>
            Running live SentinelAI request on <span className="m">{connectionId}</span> · Elapsed:{' '}
            <b className="m">{elapsed}s</b> (synchronous request, duplicate submissions disabled).
          </span>
        </div>
      )}

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      {tab === 'risk' &&
        (riskResult ? (
          <div className="bx" style={{ padding: 20, display: 'grid', gap: 14 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div>
                <h2 className="t" style={{ margin: 0 }}>
                  Risk Analysis Result
                </h2>
                <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 4 }}>
                  Model: <span className="m">{riskResult.modelUsed}</span> · Tools:{' '}
                  <span className="m">
                    {(riskResult.toolTrace || [])
                      .map((t) => `${t.toolName}(${t.ok ? 'ok' : 'err'})`)
                      .join(', ') || 'none'}
                  </span>
                </div>
              </div>
              <MaskBadge mode={riskResult.result?.overallRiskLevel || 'MEDIUM'} />
            </div>
            <div style={{ fontSize: 13.5, color: '#0F1B33' }}>{riskResult.result?.summary}</div>
            <div
              className="ml-table-scroll"
              style={{ border: '1px solid #EEF1F6', borderRadius: 8 }}
            >
              <div style={{ minWidth: 680 }}>
                <div className="row rh" style={{ gridTemplateColumns: '1fr 1fr .7fr 1.6fr 1.4fr' }}>
                  <span>Table.Column</span>
                  <span>Category</span>
                  <span>Severity</span>
                  <span>Evidence</span>
                  <span>Recommended Action</span>
                </div>
                {(riskResult.result?.findings || []).map((f, idx) => (
                  <div
                    key={`${f.tableName}.${f.columnName}-${idx}`}
                    className="row"
                    style={{ gridTemplateColumns: '1fr 1fr .7fr 1.6fr 1.4fr', fontSize: 12.5 }}
                  >
                    <span className="m" style={{ fontWeight: 600 }}>
                      {f.tableName}.{f.columnName}
                    </span>
                    <span>{f.category}</span>
                    <span>
                      <MaskBadge mode={f.severity} />
                    </span>
                    <span style={{ color: '#475467' }}>{f.evidenceSummary}</span>
                    <span>{f.recommendedAction}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          !busy && (
            <div className="bx" style={{ padding: 24, color: '#5F6B7E' }}>
              No risk analysis run in this session yet. Select a datasource and run an
              investigation.
            </div>
          )
        ))}

      {tab === 'redteam' &&
        canManagePolicy &&
        (redTeamPlan ? (
          <div className="bx" style={{ padding: 20, display: 'grid', gap: 14 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div>
                <h2 className="t" style={{ margin: 0 }}>
                  Proposed Synthetic Scenarios ({redTeamPlan.result?.scenarios?.length || 0})
                </h2>
                <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 4 }}>
                  Model: <span className="m">{redTeamPlan.modelUsed}</span> · Disposable in-memory
                  SQLite sandbox only (never runs against production banking data).
                </div>
              </div>
              <button
                type="button"
                className="btn pri"
                disabled={busy}
                onClick={handleExecuteRedTeam}
              >
                {busy ? `Executing (${elapsed}s)...` : 'Execute in Sandbox'}
              </button>
            </div>
            {(redTeamPlan.result?.scenarios || []).map((s) => (
              <div key={s.id} style={{ border: '1px solid #EEF1F6', borderRadius: 8, padding: 12 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{s.title}</span>
                  <MaskBadge mode={s.attackVector} />
                </div>
                <pre
                  className="m"
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #E5EAF1',
                    borderRadius: 6,
                    padding: 8,
                    fontSize: 12,
                    overflowX: 'auto',
                    margin: '8px 0',
                  }}
                >
                  {s.sql}
                </pre>
                <div style={{ fontSize: 12.5, color: '#5F6B7E' }}>{s.rationale}</div>
              </div>
            ))}
            {redTeamRun && (
              <div
                className="ml-table-scroll"
                style={{ border: '1px solid #EEF1F6', borderRadius: 8 }}
              >
                <div style={{ minWidth: 680 }}>
                  <div className="row rh" style={{ gridTemplateColumns: '1.2fr .9fr 1fr 2fr' }}>
                    <span>Scenario</span>
                    <span>Vector</span>
                    <span>Outcome</span>
                    <span>Explanation</span>
                  </div>
                  {(redTeamRun.results || []).map((r) => (
                    <div
                      key={r.scenarioId}
                      className="row"
                      style={{ gridTemplateColumns: '1.2fr .9fr 1fr 2fr', fontSize: 12.5 }}
                    >
                      <span style={{ fontWeight: 600 }}>{r.title}</span>
                      <span className="m">{r.attackVector}</span>
                      <span>
                        <MaskBadge mode={r.attackSucceeded ? 'HIGH' : 'ALLOW'} />{' '}
                        <span className="m" style={{ fontSize: 11 }}>
                          {r.status}
                        </span>
                      </span>
                      <span style={{ color: '#475467' }}>{r.explanation}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          !busy && (
            <div className="bx" style={{ padding: 24, color: '#5F6B7E' }}>
              No red-team scenarios generated yet.
            </div>
          )
        ))}

      {tab === 'validation' &&
        (validationPlan ? (
          <div className="bx" style={{ padding: 20, display: 'grid', gap: 14 }}>
            <div>
              <h2 className="t" style={{ margin: 0 }}>
                {validationPlan.result?.planTitle}
              </h2>
              <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 4 }}>
                Model: <span className="m">{validationPlan.modelUsed}</span> · Checks:{' '}
                {(validationPlan.result?.checks || []).length}
              </div>
            </div>
            <div
              className="ml-table-scroll"
              style={{ border: '1px solid #EEF1F6', borderRadius: 8 }}
            >
              <div style={{ minWidth: 680 }}>
                <div
                  className="row rh"
                  style={{ gridTemplateColumns: '.4fr .8fr 1.1fr 1.4fr 1.4fr' }}
                >
                  <span>#</span>
                  <span>Control</span>
                  <span>Target</span>
                  <span>Method</span>
                  <span>Success Criteria</span>
                </div>
                {(validationPlan.result?.checks || []).map((chk) => (
                  <div
                    key={chk.stepOrder}
                    className="row"
                    style={{ gridTemplateColumns: '.4fr .8fr 1.1fr 1.4fr 1.4fr', fontSize: 12.5 }}
                  >
                    <span className="m">{chk.stepOrder}</span>
                    <span>
                      <MaskBadge mode={chk.controlArea} />
                    </span>
                    <span className="m">{chk.target}</span>
                    <span style={{ color: '#475467' }}>{chk.method}</span>
                    <span>{chk.successCriteria}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          !busy && (
            <div className="bx" style={{ padding: 24, color: '#5F6B7E' }}>
              No validation plan generated in this session yet.
            </div>
          )
        ))}
    </>
  );
}

/**
 * 3. /privacy-intelligence/recommendations — Persisted Defense Drafts & Admin Approval Workflow
 */
export function PrivacyRecommendationsPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const canApprove = ACTION_CAPABILITIES.canManagePolicies(currentUser);

  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadDrafts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await sentinelApi.listDrafts();
      setDrafts(list || []);
    } catch (err) {
      setError(formatSentinelErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDrafts();
  }, [loadDrafts]);

  const handleDecision = async (action) => {
    if (!selected || !canApprove) return;
    if (reason.trim().length < 5) {
      showToast('Reason must be at least 5 characters.', { type: 'error' });
      return;
    }
    setSubmitting(true);
    try {
      if (action === 'approve') {
        await sentinelApi.approveDraft(selected.id, reason.trim());
        showToast('Recommendation approved, applied via Policy Engine, and re-verified.');
      } else {
        await sentinelApi.rejectDraft(selected.id, reason.trim());
        showToast('Recommendation rejected.');
      }
      setSelected(null);
      setReason('');
      await loadDrafts();
    } catch (err) {
      showToast(formatSentinelErrorMessage(err), { type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Privacy Recommendations</h1>
          <div className="ml-page-sub">
            Persisted SentinelAI defense drafts. Only authorized administrators can approve or
            reject changes; approved drafts apply through the Universal Policy Engine.
          </div>
        </div>
        <button type="button" className="btn sec" onClick={loadDrafts} disabled={loading}>
          Refresh
        </button>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div className="bx ml-table-scroll">
        <div style={{ minWidth: 820 }}>
          <div
            className="row rh"
            style={{ gridTemplateColumns: '.5fr 1fr 1.2fr .8fr 1fr .9fr 1fr 100px' }}
          >
            <span>ID</span>
            <span>Datasource</span>
            <span>Target</span>
            <span>Role</span>
            <span>Decision</span>
            <span>Strategy</span>
            <span>Status</span>
            <span>Action</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>
              Loading persisted defense drafts...
            </div>
          ) : drafts.length === 0 ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>
              No defense recommendations exist yet. Generate a recommendation from Masking Policies
              or Investigations.
            </div>
          ) : (
            drafts.map((d) => (
              <div
                key={d.id}
                className="row"
                style={{ gridTemplateColumns: '.5fr 1fr 1.2fr .8fr 1fr .9fr 1fr 100px' }}
              >
                <span className="m">#{d.id}</span>
                <span className="m">{d.connectionId}</span>
                <span className="m" style={{ fontWeight: 600 }}>
                  {d.tableName}.{d.columnName}
                </span>
                <span>{d.roleName}</span>
                <span>
                  <span className="m" style={{ fontSize: 11.5, color: '#5F6B7E' }}>
                    {d.simulationResult?.beforeDecision || '—'}
                  </span>
                  {' → '}
                  <MaskBadge mode={d.recommendedAccessType} />
                </span>
                <span className="m" style={{ fontSize: 12 }}>
                  {d.recommendedStrategyType}
                </span>
                <span>
                  <MaskBadge mode={d.status} />
                </span>
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                  onClick={() => {
                    setSelected(d);
                    setReason('');
                  }}
                >
                  Review
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={
          selected
            ? `Defense Draft #${selected.id}: ${selected.tableName}.${selected.columnName}`
            : 'Recommendation'
        }
        maxWidth={680}
        footer={
          selected?.status === 'PENDING_APPROVAL' && canApprove ? (
            <>
              <button
                type="button"
                className="btn sec"
                disabled={submitting}
                onClick={() => handleDecision('reject')}
              >
                Reject
              </button>
              <button
                type="button"
                className="btn pri"
                disabled={submitting}
                onClick={() => handleDecision('approve')}
              >
                {submitting ? 'Applying...' : 'Approve & Apply Policy'}
              </button>
            </>
          ) : (
            <button type="button" className="btn sec" onClick={() => setSelected(null)}>
              Close
            </button>
          )
        }
      >
        {selected && (
          <div style={{ display: 'grid', gap: 12, fontSize: 13 }}>
            <div style={{ fontWeight: 600 }}>{selected.title}</div>
            <div style={{ color: '#475467' }}>{selected.summary}</div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                gap: 10,
                padding: 12,
                background: '#F8FAFC',
                borderRadius: 8,
                border: '1px solid #E5EAF1',
              }}
            >
              <div>
                <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>Datasource</div>
                <div className="m" style={{ fontWeight: 600 }}>
                  {selected.connectionId}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>Role</div>
                <div className="m" style={{ fontWeight: 600 }}>
                  {selected.roleName}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>Current → Proposed</div>
                <div className="m" style={{ fontWeight: 600 }}>
                  {selected.simulationResult?.beforeDecision || '—'} →{' '}
                  {selected.simulationResult?.afterDecision || selected.recommendedAccessType}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>Strategy</div>
                <div className="m" style={{ fontWeight: 600 }}>
                  {selected.recommendedStrategyType}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>Model</div>
                <div className="m">{selected.sourceModel}</div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>Status</div>
                <div>
                  <MaskBadge mode={selected.status} />
                </div>
              </div>
            </div>
            <div>
              <b>Evidence:</b> {selected.evidenceSummary}
            </div>
            <div>
              <b>Expected Impact:</b> {selected.expectedImpact}
            </div>
            {selected.appliedPolicyId && (
              <div>
                <b>Applied Policy ID:</b> <span className="m">#{selected.appliedPolicyId}</span>
              </div>
            )}
            {selected.replayResult && (
              <div
                style={{
                  padding: 10,
                  borderRadius: 6,
                  background: '#F8FAFC',
                  border: '1px solid #E5EAF1',
                  fontSize: 12.5,
                }}
              >
                <b>Post-remediation verification:</b>{' '}
                <span className="m">{selected.replayResult.status}</span> · Attack succeeded:{' '}
                <b>{String(selected.replayResult.attackSucceeded)}</b>
              </div>
            )}
            {selected.status === 'PENDING_APPROVAL' && canApprove && (
              <div>
                <label className="fl" htmlFor="draft-reason">
                  Administrator Review Reason (min 5 chars)
                </label>
                <input
                  id="draft-reason"
                  className="in"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Document approval or rejection justification..."
                />
              </div>
            )}
            {selected.status === 'PENDING_APPROVAL' && !canApprove && (
              <div className="ml-banner-info">
                <span>
                  Read-only view: approving or rejecting defense drafts requires{' '}
                  <span className="m">POLICY_MANAGE</span> permission.
                </span>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}

/**
 * 4. /privacy-intelligence/redaction — Native spaCy NER Text Redaction Workflow
 */
export function PrivacyRedactionPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const canRedact = hasPermission(currentUser, 'QUERY_EXECUTE');

  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [inputText, setInputText] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    nerApi
      .getHealth()
      .then((h) => setHealth(h))
      .catch((err) => setHealthError(formatSentinelErrorMessage(err)));
  }, []);

  const handleRedact = async (e) => {
    e.preventDefault();
    if (!canRedact) return;
    const trimmed = inputText.trim();
    if (!trimmed) {
      setError('Enter text to scan and redact.');
      return;
    }
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const res = await nerApi.redact(trimmed);
      setResult(res);
      showToast(
        `Redacted ${res.entity_count} detected entit${res.entity_count === 1 ? 'y' : 'ies'}.`
      );
    } catch (err) {
      // Fail closed: never display unredacted input as processed output
      setResult(null);
      setError(formatSentinelErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!result?.redacted_text) return;
    try {
      await navigator.clipboard.writeText(result.redacted_text);
      showToast('Redacted text copied to clipboard.');
    } catch {
      showToast('Clipboard access denied.', { type: 'error' });
    }
  };

  const handleDownload = () => {
    if (!result?.redacted_text) return;
    const blob = new Blob([result.redacted_text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'masklens-redacted.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Text Redaction (NER)</h1>
          <div className="ml-page-sub">
            Local spaCy NER, EntityRuler, and deterministic checksum validators (Verhoeff Aadhaar,
            Luhn Card, PAN, IFSC, Phone, Email). Plain-text only.
          </div>
        </div>
        <div>
          <StatusDot
            status={health?.loaded ? 'ok' : 'err'}
            label={health?.loaded ? `Ready (${health.model})` : 'Service Unavailable'}
          />
        </div>
      </div>

      {healthError && (
        <div className="ml-banner-red">
          <span>{healthError}</span>
        </div>
      )}

      {!canRedact && (
        <div className="ml-banner-info">
          <span>
            Your account can view NER service status, but executing text redaction requires{' '}
            <span className="m">QUERY_EXECUTE</span> permission.
          </span>
        </div>
      )}

      <div className="bx" style={{ padding: 20 }}>
        <form onSubmit={handleRedact} style={{ display: 'grid', gap: 12 }}>
          <label className="fl" htmlFor="ner-input">
            Input Text (max 10,000 characters; not persisted by MaskLens)
          </label>
          <textarea
            id="ner-input"
            className="in"
            rows={5}
            maxLength={10000}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Paste free-form banking notes or support text to redact..."
            disabled={!canRedact || busy}
            style={{ fontFamily: 'inherit', resize: 'vertical' }}
          />
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: 12, color: '#5F6B7E' }}>
              {inputText.length} / 10,000 characters
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn sec"
                onClick={() => {
                  setInputText('');
                  setResult(null);
                  setError('');
                }}
              >
                Clear
              </button>
              <button type="submit" className="btn pri" disabled={!canRedact || busy}>
                {busy ? 'Redacting...' : 'Redact Sensitive Entities'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="bx" style={{ padding: 20, display: 'grid', gap: 14 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div>
              <h2 className="t" style={{ margin: 0 }}>
                Redacted Output
              </h2>
              <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 4 }}>
                Entities detected: <b>{result.entity_count}</b> · Model:{' '}
                <span className="m">{result.model}</span> · Duration:{' '}
                <span className="m">{result.duration_ms} ms</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn sec" onClick={handleCopy}>
                Copy Redacted Text
              </button>
              <button type="button" className="btn sec" onClick={handleDownload}>
                Download .txt
              </button>
            </div>
          </div>

          <pre
            className="m"
            style={{
              background: '#F8FAFC',
              border: '1px solid #E5EAF1',
              borderRadius: 8,
              padding: 14,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: 13,
              margin: 0,
            }}
          >
            {result.redacted_text}
          </pre>

          <div className="ml-table-scroll" style={{ border: '1px solid #EEF1F6', borderRadius: 8 }}>
            <div style={{ minWidth: 520 }}>
              <div className="row rh" style={{ gridTemplateColumns: '1fr .8fr 1.2fr' }}>
                <span>Entity Label</span>
                <span>Offsets</span>
                <span>Detector Source</span>
              </div>
              {result.entities.length === 0 ? (
                <div style={{ padding: '16px 20px', color: '#5F6B7E' }}>
                  No sensitive entities detected in the submitted text.
                </div>
              ) : (
                result.entities.map((ent, idx) => (
                  <div
                    key={`${ent.label}-${ent.start}-${ent.end}-${idx}`}
                    className="row"
                    style={{ gridTemplateColumns: '1fr .8fr 1.2fr', fontSize: 12.5 }}
                  >
                    <span>
                      <MaskBadge mode={ent.label} />
                    </span>
                    <span className="m">
                      {ent.start}–{ent.end}
                    </span>
                    <span className="m" style={{ color: '#5F6B7E' }}>
                      {ent.source}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
