import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  classificationApi,
  extractApiError,
  formatEngineLabel,
  loadDatasourceOptions,
  policyApi,
  rbacApi,
  sentinelApi,
} from '../services/api';
import { ACTION_CAPABILITIES, hasPermission } from '../permissions/rbac';
import { MaskBadge } from '../components/ui/SharedUI';
import {
  formatSentinelErrorMessage,
  useElapsedSeconds,
} from '../components/privacy/InvestigationPanel';
import { ArrowLeftIcon, PlusIcon } from '../components/Icons';

const FALLBACK_ROLES = [
  { id: 1, name: 'ADMIN' },
  { id: 2, name: 'SECURITY_OFFICER' },
  { id: 3, name: 'SUPPORT' },
  { id: 4, name: 'ANALYST' },
  { id: 5, name: 'AUDITOR' },
  { id: 6, name: 'DEVELOPER' },
];

export default function PoliciesPage({ view = 'matrix' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState('Policies');
  const [connections, setConnections] = useState([
    { connectionId: 'saffron_bank', type: 'sqlite' },
  ]);
  const [connectionId, setConnectionId] = useState('saffron_bank');
  const [policies, setPolicies] = useState([]);
  const [strategies, setStrategies] = useState([]);
  const [roles, setRoles] = useState(FALLBACK_ROLES);
  const [columns, setColumns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [accessFilter, setAccessFilter] = useState('ALL');

  // Create form state
  const [policyName, setPolicyName] = useState('');
  const [description, setDescription] = useState('');
  const [roleId, setRoleId] = useState(4);
  const [columnClassificationId, setColumnClassificationId] = useState('');
  const [accessType, setAccessType] = useState('MASK');
  const [maskingStrategyId, setMaskingStrategyId] = useState('');
  const [policyStatus, setPolicyStatus] = useState('ACTIVE');
  const [priority, setPriority] = useState(10);
  const [changeReason, setChangeReason] = useState('Initial policy creation via console');
  const [saving, setSaving] = useState(false);

  // Detail state
  const [detailPolicy, setDetailPolicy] = useState(null);
  const [versions, setVersions] = useState([]);
  const [reasonInput, setReasonInput] = useState('Administrative policy state change');

  // Contextual policy assistance (Policy Engine simulation + SentinelAI defense draft)
  const [simResult, setSimResult] = useState(null);
  const [simError, setSimError] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiDraftResult, setAiDraftResult] = useState(null);
  const [aiError, setAiError] = useState('');
  const aiElapsed = useElapsedSeconds(aiBusy);

  const handleRecommendLeastPrivilege = async () => {
    const col = columns.find((c) => String(c.id) === String(columnClassificationId));
    const roleObj = roles.find((r) => String(r.id) === String(roleId));
    if (!col || !roleObj) {
      setAiError('Select a target role and column first.');
      return;
    }
    setAiBusy(true);
    setAiError('');
    setAiDraftResult(null);
    try {
      const res = await sentinelApi.createDefenseDraft({
        connectionId,
        targetRoleName: roleObj.name,
        targetTableName: col.tableName,
        targetColumnName: col.columnName,
        findingContext: `Least-privilege policy assistance requested from Masking Policies create form for ${roleObj.name} on ${col.tableName}.${col.columnName} (${col.currentClassification}).`,
      });
      setAiDraftResult(res?.draft || null);
      showToast('Reviewable defense draft created in Privacy Recommendations.');
    } catch (err) {
      setAiError(formatSentinelErrorMessage(err));
    } finally {
      setAiBusy(false);
    }
  };

  const handleSimulateAccess = async () => {
    const col = columns.find((c) => String(c.id) === String(columnClassificationId));
    if (!col) {
      setSimError('Select a target column first.');
      return;
    }
    setSimError('');
    setSimResult(null);
    try {
      const res = await policyApi.evaluate({
        connectionId,
        schemaName: col.schemaName || 'main',
        tableName: col.tableName,
        columnName: col.columnName,
      });
      setSimResult(res?.data || res);
    } catch (err) {
      setSimError(extractApiError(err, 'Unable to evaluate current policy decision.').message);
    }
  };

  const canManage = ACTION_CAPABILITIES.canManagePolicies(currentUser);
  const canManageDs = ACTION_CAPABILITIES.canManageConnections(currentUser);
  const canListRoles = hasPermission(currentUser, 'ROLE_MANAGE');

  const loadPoliciesAndCatalog = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [opts, polList, stratList, clsList] = await Promise.all([
        loadDatasourceOptions({ canManageConnections: canManageDs }),
        policyApi.listPolicies({ connectionId }),
        policyApi.listStrategies(),
        classificationApi.listResults({ connectionId }),
      ]);
      if (opts.length > 0) setConnections(opts);
      setPolicies(polList);
      setStrategies(stratList);
      setColumns(clsList);
      if (stratList.length > 0 && !maskingStrategyId) {
        setMaskingStrategyId(String(stratList[0].id));
      }
      if (clsList.length > 0) {
        const stillValid = clsList.some((c) => String(c.id) === String(columnClassificationId));
        if (!stillValid) {
          const firstApproved = clsList.find((c) => !c.isQuarantined) || clsList[0];
          setColumnClassificationId(String(firstApproved.id));
        }
      } else {
        setColumnClassificationId('');
      }
      if (canListRoles) {
        try {
          const rList = await rbacApi.listRoles();
          if (rList.length > 0) setRoles(rList);
        } catch {
          // keep fallback catalog
        }
      }
    } catch (err) {
      setError(extractApiError(err, 'Failed to load masking policies.').message);
    } finally {
      setLoading(false);
    }
  }, [canListRoles, canManageDs, connectionId, columnClassificationId, maskingStrategyId]);

  useEffect(() => {
    void loadPoliciesAndCatalog().catch((err) => {
      setError(extractApiError(err, 'Failed to load masking policies.').message);
      setLoading(false);
    });
  }, [loadPoliciesAndCatalog]);

  useEffect(() => {
    if (view !== 'detail' || !id) return;
    let cancelled = false;
    async function loadDetail() {
      try {
        const [p, v] = await Promise.all([
          policyApi.getPolicy(id),
          policyApi.getPolicyVersions(id),
        ]);
        if (!cancelled) {
          setDetailPolicy(p);
          setVersions(v);
        }
      } catch (err) {
        if (!cancelled) {
          setError(extractApiError(err, 'Policy not found.').message);
        }
      }
    }
    void loadDetail().catch((err) => {
      if (!cancelled) {
        setError(extractApiError(err, 'Policy not found.').message);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [view, id]);

  const handleCreatePolicy = async (e) => {
    e.preventDefault();
    if (!policyName.trim() || !columnClassificationId) {
      showToast('Policy name and target column are required.', { type: 'error' });
      return;
    }
    setSaving(true);
    try {
      const created = await policyApi.createPolicy({
        policyName: policyName.trim(),
        description: description.trim(),
        connectionId,
        roleId: Number(roleId),
        columnClassificationId: Number(columnClassificationId),
        accessType,
        maskingStrategyId: accessType === 'MASK' ? Number(maskingStrategyId) : null,
        policyStatus,
        priority: Number(priority) || 10,
        changeReason: changeReason.trim() || undefined,
      });
      showToast(`Created policy "${created.policyName}"`);
      navigate(`/policies/${created.id}`);
    } catch (err) {
      showToast(extractApiError(err, 'Failed to create policy.').message, { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActivation = async (pol) => {
    const activate = pol.policyStatus !== 'ACTIVE';
    try {
      const updated = activate
        ? await policyApi.activatePolicy(pol.id, reasonInput)
        : await policyApi.deactivatePolicy(pol.id, reasonInput);
      setDetailPolicy(updated);
      const vers = await policyApi.getPolicyVersions(pol.id);
      setVersions(vers);
      showToast(activate ? 'Policy activated' : 'Policy deactivated');
      loadPoliciesAndCatalog();
    } catch (err) {
      showToast(extractApiError(err, 'Policy transition failed.').message, { type: 'error' });
    }
  };

  const filteredPolicies = useMemo(
    () =>
      policies.filter((p) => {
        if (statusFilter !== 'ALL' && p.policyStatus !== statusFilter) return false;
        if (accessFilter !== 'ALL' && p.accessType !== accessFilter) return false;
        return true;
      }),
    [policies, statusFilter, accessFilter]
  );

  if (view === 'create') {
    return (
      <>
        <div>
          <button
            type="button"
            className="btn sec"
            style={{ height: 34, padding: '0 12px' }}
            onClick={() => navigate('/policies')}
          >
            <ArrowLeftIcon size={15} />
            <span>Back to Policies</span>
          </button>
        </div>
        <div className="ml-page-head">
          <div>
            <h1 className="ml-page-title">Create Masking Policy</h1>
            <div className="ml-page-sub">
              Define a database-independent ALLOW, MASK, or DENY rule backed by the Universal Policy
              Engine.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <select
              className="sel-native"
              aria-label="Target datasource"
              value={connectionId}
              onChange={(e) => setConnectionId(e.target.value)}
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
          </div>
        </div>
        <form
          onSubmit={handleCreatePolicy}
          className="bx"
          style={{
            padding: '24px 26px',
            maxWidth: 680,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="pol-name">
                Policy Name (letters, digits, _, ., -)
              </label>
              <input
                id="pol-name"
                className="in m"
                value={policyName}
                onChange={(e) => setPolicyName(e.target.value)}
                placeholder="e.g. ANALYST_CUSTOMER_EMAIL_MASK"
              />
            </div>
            <div>
              <label className="fl" htmlFor="pol-role">
                Target RBAC Role
              </label>
              <select
                id="pol-role"
                className="in sel-native"
                value={roleId}
                onChange={(e) => setRoleId(Number(e.target.value))}
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="fl" htmlFor="pol-col">
              Target Discovered Column
            </label>
            <select
              id="pol-col"
              className="in sel-native m"
              value={columnClassificationId}
              onChange={(e) => setColumnClassificationId(e.target.value)}
            >
              {columns.map((c) => (
                <option key={c.id} value={c.id}>
                  [{c.connectionId}] {c.tableName}.{c.columnName} ({c.currentClassification} /{' '}
                  {c.reviewStatus})
                </option>
              ))}
            </select>
          </div>

          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="pol-access">
                Access Decision
              </label>
              <select
                id="pol-access"
                className="in sel-native"
                value={accessType}
                onChange={(e) => setAccessType(e.target.value)}
              >
                <option value="ALLOW">ALLOW (Unmasked)</option>
                <option value="MASK">MASK (Transform via Strategy)</option>
                <option value="DENY">DENY (Block &amp; Omit)</option>
              </select>
            </div>
            {accessType === 'MASK' && (
              <div>
                <label className="fl" htmlFor="pol-strat">
                  Masking Strategy
                </label>
                <select
                  id="pol-strat"
                  className="in sel-native"
                  value={maskingStrategyId}
                  onChange={(e) => setMaskingStrategyId(e.target.value)}
                >
                  {strategies.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.strategyName} ({s.strategyType})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="pol-status">
                Initial Status
              </label>
              <select
                id="pol-status"
                className="in sel-native"
                value={policyStatus}
                onChange={(e) => setPolicyStatus(e.target.value)}
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="DRAFT">DRAFT</option>
              </select>
            </div>
            <div>
              <label className="fl" htmlFor="pol-prio">
                Priority
              </label>
              <input
                id="pol-prio"
                type="number"
                className="in"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="fl" htmlFor="pol-desc">
              Description &amp; Change Reason
            </label>
            <input
              id="pol-desc"
              className="in"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional compliance note"
              style={{ marginBottom: 8 }}
            />
            <input
              className="in"
              value={changeReason}
              onChange={(e) => setChangeReason(e.target.value)}
              placeholder="Change reason"
            />
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn sec" onClick={() => navigate('/policies')}>
              Cancel
            </button>
            <button type="button" className="btn sec" onClick={handleSimulateAccess}>
              Explain Current Decision
            </button>
            <button
              type="button"
              className="btn sec"
              disabled={aiBusy}
              onClick={handleRecommendLeastPrivilege}
            >
              {aiBusy ? `Drafting (${aiElapsed}s)...` : 'Recommend Least-Privilege Draft'}
            </button>
            <button type="submit" className="btn pri" disabled={saving}>
              {saving ? 'Creating...' : 'Create policy'}
            </button>
          </div>
          {simError && (
            <div className="ml-banner-red">
              <span>{simError}</span>
            </div>
          )}
          {simResult && (
            <div
              style={{
                border: '1px solid #E5EAF1',
                background: '#F8FAFC',
                borderRadius: 8,
                padding: 12,
                fontSize: 12.5,
              }}
            >
              <b>Current Policy Engine Decision:</b>{' '}
              <MaskBadge mode={simResult.decision || 'DENY'} />{' '}
              <span className="m">{simResult.reasonCode || ''}</span>
              {simResult.explanation && (
                <div style={{ color: '#475467', marginTop: 4 }}>{simResult.explanation}</div>
              )}
            </div>
          )}
          {aiError && (
            <div className="ml-banner-red">
              <span>{aiError}</span>
            </div>
          )}
          {aiDraftResult && (
            <div
              style={{
                border: '1px solid #D0E1FD',
                background: '#F4F8FF',
                borderRadius: 8,
                padding: 12,
                fontSize: 12.5,
              }}
            >
              <b>Draft #{aiDraftResult.id} Created (Pending Admin Approval):</b>{' '}
              <span className="m">
                {aiDraftResult.simulationResult?.beforeDecision || '—'} →{' '}
                {aiDraftResult.recommendedAccessType} ({aiDraftResult.recommendedStrategyType})
              </span>
              <div style={{ marginTop: 4 }}>
                <Link to="/privacy-intelligence/recommendations">Open Recommendations Queue →</Link>
              </div>
            </div>
          )}
        </form>
      </>
    );
  }

  if (view === 'detail') {
    if (!detailPolicy) {
      return (
        <div className="bx" style={{ padding: 28, color: '#5F6B7E' }}>
          {error || 'Loading policy details...'}
        </div>
      );
    }

    return (
      <>
        <div>
          <button
            type="button"
            className="btn sec"
            style={{ height: 34, padding: '0 12px' }}
            onClick={() => navigate('/policies')}
          >
            <ArrowLeftIcon size={15} />
            <span>Back to Policies</span>
          </button>
        </div>

        <div className="ml-page-head">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 className="ml-page-title" style={{ marginBottom: 0 }}>
                {detailPolicy.policyName}
              </h1>
              <MaskBadge mode={detailPolicy.accessType} />
              <MaskBadge mode={detailPolicy.policyStatus} />
            </div>
            <div className="ml-page-sub m" style={{ marginTop: 6 }}>
              Role: {detailPolicy.roleName} · Target: {detailPolicy.connectionId}.
              {detailPolicy.tableName}.{detailPolicy.columnName} · Version v{detailPolicy.version}
            </div>
          </div>
          {canManage && (
            <button
              type="button"
              className={detailPolicy.policyStatus === 'ACTIVE' ? 'btn sec' : 'btn pri'}
              onClick={() => handleToggleActivation(detailPolicy)}
            >
              {detailPolicy.policyStatus === 'ACTIVE' ? 'Deactivate policy' : 'Activate policy'}
            </button>
          )}
        </div>

        <div className="bx" style={{ padding: '18px 22px' }}>
          <div className="ml-grid-1-1">
            <div>
              <div className="lb">Masking Strategy</div>
              <div className="m" style={{ fontWeight: 600, marginTop: 4 }}>
                {detailPolicy.maskingStrategy
                  ? `${detailPolicy.maskingStrategy.strategyName} (${detailPolicy.maskingStrategy.strategyType})`
                  : 'None (ALLOW / DENY)'}
              </div>
            </div>
            {canManage && (
              <div>
                <label className="fl" htmlFor="pol-reason">
                  Change Reason
                </label>
                <input
                  id="pol-reason"
                  className="in"
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                />
              </div>
            )}
          </div>
        </div>

        <div className="bx ml-table-scroll">
          <div className="hd" style={{ paddingBottom: 12 }}>
            <h2 className="t">Immutable Policy Version History ({versions.length})</h2>
          </div>
          <div style={{ minWidth: 640 }}>
            <div className="row rh" style={{ gridTemplateColumns: '.6fr 1fr 1.8fr 1fr' }}>
              <span>Version</span>
              <span>Changed By</span>
              <span>Reason</span>
              <span>Created</span>
            </div>
            {versions.map((v) => (
              <div key={v.id} className="row" style={{ gridTemplateColumns: '.6fr 1fr 1.8fr 1fr' }}>
                <span className="m" style={{ fontWeight: 700 }}>
                  v{v.versionNumber}
                </span>
                <span>{v.changedBy}</span>
                <span>{v.changeReason}</span>
                <span style={{ fontSize: 12, color: '#5F6B7E' }}>
                  {new Date(v.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Masking Policies</h1>
          <div className="ml-page-sub">
            Database-agnostic ALLOW / MASK / DENY rules scoped strictly per datasource and enforced
            across SQL adapters.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="sel-native"
            aria-label="Target datasource"
            value={connectionId}
            onChange={(e) => setConnectionId(e.target.value)}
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
          {canManage && (
            <button type="button" className="btn pri" onClick={() => navigate('/policies/new')}>
              <PlusIcon size={15} />
              <span>Create policy</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div className="ml-tabs">
        {[`Policies (${policies.length})`, `Strategies (${strategies.length})`].map((lbl) => {
          const key = lbl.split(' ')[0];
          return (
            <button
              key={key}
              type="button"
              className={`ml-tab ${tab === key ? 'active' : ''}`}
              onClick={() => setTab(key)}
            >
              {lbl}
            </button>
          );
        })}
      </div>

      {tab === 'Policies' && (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <select
              className="sel-native"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter status"
            >
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="DRAFT">DRAFT</option>
              <option value="DISABLED">DISABLED</option>
            </select>
            <select
              className="sel-native"
              value={accessFilter}
              onChange={(e) => setAccessFilter(e.target.value)}
              aria-label="Filter access"
            >
              <option value="ALL">All access types</option>
              <option value="ALLOW">ALLOW</option>
              <option value="MASK">MASK</option>
              <option value="DENY">DENY</option>
            </select>
          </div>

          <div className="bx ml-table-scroll">
            <div style={{ minWidth: 760 }}>
              <div
                className="row rh"
                style={{ gridTemplateColumns: '1.3fr .8fr 1.2fr .8fr 1fr .8fr 90px' }}
              >
                <span>Policy</span>
                <span>Role</span>
                <span>Target Column</span>
                <span>Decision</span>
                <span>Strategy</span>
                <span>Status</span>
                <span>View</span>
              </div>
              {loading ? (
                <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>
                  Loading masking policies...
                </div>
              ) : filteredPolicies.length === 0 ? (
                <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>
                  No masking policies configured yet. Queries fail closed (DENY) by default until
                  policies are created and activated.
                </div>
              ) : (
                filteredPolicies.map((p) => (
                  <div
                    key={p.id}
                    className="row"
                    style={{ gridTemplateColumns: '1.3fr .8fr 1.2fr .8fr 1fr .8fr 90px' }}
                  >
                    <div>
                      <Link to={`/policies/${p.id}`} style={{ fontWeight: 600 }}>
                        {p.policyName}
                      </Link>
                      <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>
                        v{p.version} · priority {p.priority}
                      </div>
                    </div>
                    <span className="m">{p.roleName}</span>
                    <div>
                      <div className="m" style={{ fontSize: 12.5 }}>
                        {p.tableName}.{p.columnName}
                      </div>
                      <div style={{ fontSize: 11, color: '#5F6B7E' }}>
                        {p.connectionId} ({formatEngineLabel('', p.connectionId)})
                      </div>
                    </div>
                    <span>
                      <MaskBadge mode={p.accessType} />
                    </span>
                    <span className="m" style={{ fontSize: 12 }}>
                      {p.maskingStrategy?.strategyName || '—'}
                    </span>
                    <span>
                      <MaskBadge mode={p.policyStatus} />
                    </span>
                    <Link
                      to={`/policies/${p.id}`}
                      className="btn sec"
                      style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                    >
                      Open
                    </Link>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {tab === 'Strategies' && (
        <div className="bx ml-table-scroll">
          <div style={{ minWidth: 660 }}>
            <div className="row rh" style={{ gridTemplateColumns: '1.2fr 1fr 1.4fr 1.8fr' }}>
              <span>Strategy Name</span>
              <span>Type</span>
              <span>Configuration</span>
              <span>Description</span>
            </div>
            {strategies.map((s) => (
              <div
                key={s.id}
                className="row"
                style={{ gridTemplateColumns: '1.2fr 1fr 1.4fr 1.8fr' }}
              >
                <span className="m" style={{ fontWeight: 600 }}>
                  {s.strategyName}
                </span>
                <span>
                  <MaskBadge mode={s.strategyType} />
                </span>
                <span className="m" style={{ fontSize: 12 }}>
                  {JSON.stringify(s.configuration)}
                </span>
                <span style={{ fontSize: 13, color: '#3B475C' }}>{s.description}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
