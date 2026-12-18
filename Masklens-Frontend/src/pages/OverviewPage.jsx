import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  accessRequestApi,
  auditApi,
  classificationApi,
  databaseApi,
  policyApi,
  sentinelApi,
} from '../services/api';
import {
  hasAnyPermission,
  hasPermission,
  isSqlWorkspaceEligible,
  ROLES,
} from '../permissions/rbac';
import { MaskBadge, StatusDot } from '../components/ui/SharedUI';

export default function OverviewPage() {
  const { currentUser, roleId } = useAuth();
  const navigate = useNavigate();

  const [dbHealth, setDbHealth] = useState(null);
  const [clsSummary, setClsSummary] = useState(null);
  const [policiesCount, setPoliciesCount] = useState(null);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [auditVerify, setAuditVerify] = useState(null);
  const [recentEvents, setRecentEvents] = useState([]);
  const [sentinelHealth, setSentinelHealth] = useState(null);
  const [pendingDraftsCount, setPendingDraftsCount] = useState(null);

  const canViewPolicy = hasPermission(currentUser, 'POLICY_VIEW');
  const canViewAudit = hasPermission(currentUser, 'AUDIT_VIEW');
  const canVerifyAudit = hasPermission(currentUser, 'AUDIT_VERIFY');
  const sqlEligible = isSqlWorkspaceEligible(currentUser, roleId);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const jobs = [
        databaseApi
          .getHealth()
          .then((res) => !cancelled && setDbHealth(res))
          .catch(() => {}),
        accessRequestApi
          .list({ status: 'PENDING' })
          .then((res) => !cancelled && setPendingRequests(res || []))
          .catch(() => {}),
      ];

      if (canViewPolicy) {
        jobs.push(
          classificationApi
            .getLatest()
            .then((res) => !cancelled && setClsSummary(res))
            .catch(() => {}),
          policyApi
            .listPolicies()
            .then((res) => !cancelled && setPoliciesCount((res || []).length))
            .catch(() => {}),
          sentinelApi
            .getHealth()
            .then((res) => !cancelled && setSentinelHealth(res))
            .catch(() => !cancelled && setSentinelHealth({ available: false })),
          sentinelApi
            .listDrafts()
            .then(
              (res) =>
                !cancelled &&
                setPendingDraftsCount(
                  (res || []).filter((d) => d.status === 'PENDING_APPROVAL').length
                )
            )
            .catch(() => {})
        );
      }

      if (canVerifyAudit) {
        jobs.push(
          auditApi
            .verifyChain()
            .then((res) => !cancelled && setAuditVerify(res))
            .catch(() => {})
        );
      }

      if (canViewAudit) {
        jobs.push(
          auditApi
            .listEvents({ limit: 8 })
            .then((res) => !cancelled && setRecentEvents(res?.data || []))
            .catch(() => {})
        );
      }

      await Promise.all(jobs);
    }
    void load().catch(() => {
      // Individual status requests already handle their own fallback state
    });
    return () => {
      cancelled = true;
    };
  }, [canViewPolicy, canViewAudit, canVerifyAudit]);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Welcome, {currentUser.username}</h1>
          <div className="ml-page-sub">{currentUser.bannerText}</div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {sqlEligible && (
            <button type="button" className="btn pri" onClick={() => navigate('/query')}>
              Open SQL Query Workspace
            </button>
          )}
          {hasPermission(currentUser, 'CLASSIFICATION_REVIEW') && (
            <button type="button" className="btn pri" onClick={() => navigate('/classification')}>
              Review Classification ({clsSummary?.pendingReviewCount ?? 0})
            </button>
          )}
          {hasPermission(currentUser, 'POLICY_MANAGE') && (
            <button type="button" className="btn sec" onClick={() => navigate('/policies/new')}>
              Create Policy
            </button>
          )}
          {hasPermission(currentUser, 'DATASOURCE_MANAGE') && (
            <button type="button" className="btn sec" onClick={() => navigate('/connections')}>
              Inspect Connections
            </button>
          )}
          {canViewAudit && !hasPermission(currentUser, 'CLASSIFICATION_REVIEW') && (
            <button type="button" className="btn pri" onClick={() => navigate('/audit')}>
              Verify Audit Chain
            </button>
          )}
          {(roleId === ROLES.TELLER || roleId === ROLES.CSO) && (
            <button type="button" className="btn pri" onClick={() => navigate('/customer-lookup')}>
              Open Customer Lookup
            </button>
          )}
        </div>
      </div>

      <div className="ml-banner-info">
        <span>
          Authenticated Principal: <b>{currentUser.username}</b> · Roles:{' '}
          <span className="m">{(currentUser.roles || []).join(', ') || 'None'}</span> · Permissions:{' '}
          <b>{(currentUser.permissions || []).length}</b>
        </span>
        {hasAnyPermission(currentUser, ['AUDIT_VIEW', 'ROLE_MANAGE', 'POLICY_VIEW']) && (
          <Link to="/navigation-matrix">Role Navigation Map</Link>
        )}
      </div>

      <div className="bx ml-kpi-4">
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Bank Core Status</div>
          <div style={{ marginTop: 8 }}>
            <StatusDot
              label={dbHealth?.databases?.bank?.connected ? 'Connected (READ_ONLY)' : 'Checking'}
              color={dbHealth?.databases?.bank?.connected ? '#16A34A' : '#D97706'}
            />
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 4 }}>
            Metadata: {dbHealth?.databases?.metadata?.connected ? 'READ_WRITE OK' : '—'}
          </div>
        </div>

        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Classification State</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            {clsSummary ? `${clsSummary.totalColumns} cols` : canViewPolicy ? '0' : 'Restricted'}
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 2 }}>
            {clsSummary
              ? `${clsSummary.quarantinedCount ?? 0} quarantined · ${clsSummary.pendingReviewCount ?? 0} pending`
              : 'Metadata scope'}
          </div>
        </div>

        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Masking Policies</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            {policiesCount !== null ? policiesCount : '—'}
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 2 }}>
            {canViewPolicy ? <Link to="/explain">Explain My Mask →</Link> : 'Policy view scoped'}
          </div>
        </div>

        <div style={{ padding: '18px 22px' }}>
          <div className="lb">
            {canViewAudit ? 'Audit Chain Integrity' : 'Pending Access Requests'}
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
            {canViewAudit
              ? auditVerify
                ? `${auditVerify.status} (${auditVerify.totalEvents})`
                : '—'
              : pendingRequests.length}
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 2 }}>
            {canViewAudit ? (
              <Link to="/audit">Open Audit Verification</Link>
            ) : (
              <Link to="/access-requests">View Access Requests</Link>
            )}
          </div>
        </div>
      </div>

      {canViewPolicy && (
        <div
          className="bx"
          style={{
            padding: '14px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 18,
              flexWrap: 'wrap',
              fontSize: 13,
            }}
          >
            <span style={{ fontWeight: 600, color: '#0F1B33' }}>Privacy Intelligence</span>
            <StatusDot
              status={sentinelHealth?.available ? 'ok' : sentinelHealth ? 'err' : 'warn'}
              label={
                sentinelHealth?.available
                  ? `SentinelAI ready (${sentinelHealth.selectedModel})`
                  : sentinelHealth
                    ? 'SentinelAI unavailable'
                    : 'Checking SentinelAI...'
              }
            />
            <span style={{ color: '#5F6B7E' }}>
              Pending defense approvals:{' '}
              <b style={{ color: '#0F1B33' }}>
                {pendingDraftsCount !== null ? pendingDraftsCount : '—'}
              </b>
            </span>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Link to="/privacy-intelligence/investigations" style={{ fontSize: 12.5 }}>
              Investigations
            </Link>
            <Link to="/privacy-intelligence/recommendations" style={{ fontSize: 12.5 }}>
              Recommendations
            </Link>
            <Link to="/privacy-intelligence" style={{ fontSize: 12.5 }}>
              Open hub →
            </Link>
          </div>
        </div>
      )}

      {canViewAudit && recentEvents.length > 0 && (
        <div className="bx ml-table-scroll">
          <div className="hd" style={{ paddingBottom: 12 }}>
            <h2 className="t">Latest Tamper-Evident Audit Events</h2>
            <Link to="/audit">View all events</Link>
          </div>
          <div style={{ minWidth: 640 }}>
            <div className="row rh" style={{ gridTemplateColumns: '.6fr .9fr 1.4fr 1.1fr .8fr' }}>
              <span>Seq</span>
              <span>Type</span>
              <span>Action</span>
              <span>Resource</span>
              <span>Outcome</span>
            </div>
            {recentEvents.map((ev) => (
              <div
                key={ev.id}
                className="row"
                style={{ gridTemplateColumns: '.6fr .9fr 1.4fr 1.1fr .8fr' }}
              >
                <Link to={`/audit/${ev.id}`} className="m">
                  #{ev.chainSeq}
                </Link>
                <span>
                  <MaskBadge mode={ev.eventType} />
                </span>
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
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
