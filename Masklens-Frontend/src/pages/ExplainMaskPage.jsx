import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { classificationApi, extractApiError, policyApi } from '../services/api';
import { ACTION_CAPABILITIES } from '../permissions/rbac';
import { MaskBadge } from '../components/ui/SharedUI';

export default function ExplainMaskPage() {
  const { currentUser } = useAuth();
  const [columns, setColumns] = useState([]);
  const [connectionId, setConnectionId] = useState('saffron_bank');
  const [tableName, setTableName] = useState('');
  const [columnName, setColumnName] = useState('');

  const [evalResult, setEvalResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const clsList = await classificationApi.listResults();
        if (cancelled) return;
        setColumns(clsList);
        if (clsList.length > 0) {
          const preferred =
            clsList.find((c) => c.tableName === 'customers' && c.columnName === 'emailid') ||
            clsList[0];
          setConnectionId(preferred.connectionId);
          setTableName(preferred.tableName);
          setColumnName(preferred.columnName);
        }
      } catch (err) {
        if (!cancelled) {
          setError(extractApiError(err, 'Unable to load schema classifications.').message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load().catch((err) => {
      if (!cancelled) {
        setError(extractApiError(err, 'Unable to load schema classifications.').message);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const connections = useMemo(
    () => Array.from(new Set(columns.map((c) => c.connectionId))),
    [columns]
  );

  const tables = useMemo(
    () =>
      Array.from(
        new Set(columns.filter((c) => c.connectionId === connectionId).map((c) => c.tableName))
      ),
    [columns, connectionId]
  );

  const tableColumns = useMemo(
    () => columns.filter((c) => c.connectionId === connectionId && c.tableName === tableName),
    [columns, connectionId, tableName]
  );

  useEffect(() => {
    if (tables.length > 0 && !tables.includes(tableName)) {
      setTableName(tables[0]);
    }
  }, [tables, tableName]);

  useEffect(() => {
    if (tableColumns.length > 0 && !tableColumns.some((c) => c.columnName === columnName)) {
      setColumnName(tableColumns[0].columnName);
    }
  }, [tableColumns, columnName]);

  const activeColRecord = tableColumns.find((c) => c.columnName === columnName) || null;

  const evaluateSelected = useCallback(async () => {
    if (!connectionId || !tableName || !columnName) return;
    setEvaluating(true);
    setError('');
    try {
      const res = await policyApi.evaluate({
        sourceId: connectionId,
        schemaName: activeColRecord?.schemaName || 'main',
        tableName,
        columnName,
      });
      setEvalResult(res);
    } catch (err) {
      setError(extractApiError(err, 'Policy evaluation failed.').message);
      setEvalResult(null);
    } finally {
      setEvaluating(false);
    }
  }, [connectionId, tableName, columnName, activeColRecord]);

  useEffect(() => {
    void evaluateSelected().catch((err) => {
      setError(extractApiError(err, 'Policy evaluation failed.').message);
      setEvalResult(null);
      setEvaluating(false);
    });
  }, [evaluateSelected]);

  const decision = evalResult?.data || null;
  const explain = evalResult?.explain || null;
  const canReviewClassification = ACTION_CAPABILITIES.canApproveClassification(currentUser);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Explain My Mask</h1>
          <div className="ml-page-sub">
            Live backend policy evaluation for your authenticated identity (
            <b>{currentUser.username}</b> · Roles:{' '}
            <b>{(currentUser.roles || []).join(', ') || 'None'}</b>).
          </div>
        </div>
        <button
          type="button"
          className="btn pri"
          disabled={evaluating || loading}
          onClick={evaluateSelected}
        >
          {evaluating ? 'Evaluating...' : 'Re-evaluate decision'}
        </button>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div
        className="bx"
        style={{
          padding: '18px 22px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 14,
        }}
      >
        <div>
          <label className="fl" htmlFor="exp-db">
            Connection
          </label>
          <select
            id="exp-db"
            className="in sel-native"
            value={connectionId}
            onChange={(e) => setConnectionId(e.target.value)}
          >
            {connections.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="exp-tb">
            Table
          </label>
          <select
            id="exp-tb"
            className="in sel-native"
            value={tableName}
            onChange={(e) => setTableName(e.target.value)}
          >
            {tables.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="exp-col">
            Column
          </label>
          <select
            id="exp-col"
            className="in sel-native m"
            value={columnName}
            onChange={(e) => setColumnName(e.target.value)}
          >
            {tableColumns.map((col) => (
              <option key={col.id} value={col.columnName}>
                {col.columnName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="fl" htmlFor="exp-principal">
            Evaluated Principal
          </label>
          <input
            id="exp-principal"
            className="in"
            readOnly
            value={`${currentUser.username} (${(currentUser.roles || []).join(', ')})`}
            style={{ background: '#F8FAFC' }}
          />
        </div>
      </div>

      {decision?.reasonCode === 'COLUMN_QUARANTINED' && (
        <div className="ml-banner-amber">
          <span>
            <b>
              <span className="m">
                {tableName}.{columnName}
              </span>{' '}
              is QUARANTINED.
            </b>{' '}
            MaskLens enforces fail-closed denial on quarantined or unreviewed columns.
          </span>
          {canReviewClassification ? (
            <Link to="/classification">Review in Classification →</Link>
          ) : (
            <span style={{ fontSize: 12.5 }}>Requires Security Officer / Admin approval</span>
          )}
        </div>
      )}

      {decision && (
        <div
          className="bx"
          style={{ padding: '24px 26px', display: 'flex', flexDirection: 'column', gap: 18 }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <div style={{ fontSize: 12.5, color: '#5F6B7E', fontWeight: 600 }}>
                Backend Policy Decision (`POST /api/policies/evaluate`)
              </div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }} className="m">
                {tableName}.{columnName}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <MaskBadge mode={decision.classification} />
              <MaskBadge mode={decision.decision} />
            </div>
          </div>

          <div className="ml-grid-1-1">
            <div style={{ padding: 14, borderRadius: 10, border: '1px solid #E3E8EF' }}>
              <div className="lb">Reason Code</div>
              <div className="m" style={{ fontSize: 14.5, fontWeight: 600, marginTop: 6 }}>
                {decision.reasonCode}
              </div>
            </div>
            <div style={{ padding: 14, borderRadius: 10, border: '1px solid #E3E8EF' }}>
              <div className="lb">Masking Strategy</div>
              <div className="m" style={{ fontSize: 14.5, fontWeight: 600, marginTop: 6 }}>
                {decision.maskingStrategy
                  ? `${decision.maskingStrategy.name} (${decision.maskingStrategy.type})`
                  : decision.decision === 'ALLOW'
                    ? 'Direct Unmasked Value'
                    : 'Blocked / Field Omitted'}
              </div>
            </div>
          </div>

          <div style={{ borderTop: '1px solid #EEF1F6', paddingTop: 16 }}>
            <h2 className="t" style={{ marginBottom: 10 }}>
              Policy Evaluation Trace
            </h2>
            <div style={{ fontSize: 14, color: '#3B475C', lineHeight: 1.6, marginBottom: 12 }}>
              {decision.explanation || explain?.summary}
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: 12,
                fontSize: 13,
              }}
            >
              <div style={{ padding: 12, background: '#F8FAFC', borderRadius: 8 }}>
                <div className="lb">Evaluated Roles</div>
                <div className="m" style={{ marginTop: 4 }}>
                  {(decision.evaluatedRoles || []).join(', ') || 'None'}
                </div>
              </div>
              <div style={{ padding: 12, background: '#F8FAFC', borderRadius: 8 }}>
                <div className="lb">Matched Policy</div>
                <div className="m" style={{ marginTop: 4 }}>
                  {decision.policyName
                    ? `${decision.policyName} (v${decision.policyVersion || 1})`
                    : 'Default Fail-Closed Rule'}
                </div>
              </div>
              <div style={{ padding: 12, background: '#F8FAFC', borderRadius: 8 }}>
                <div className="lb">Temporary Grant</div>
                <div className="m" style={{ marginTop: 4 }}>
                  {decision.temporaryGrantId
                    ? `Grant #${decision.temporaryGrantId} (expires ${decision.temporaryGrantExpiresAt})`
                    : 'None active'}
                </div>
              </div>
              <div style={{ padding: 12, background: '#F8FAFC', borderRadius: 8 }}>
                <div className="lb">Precedence Conflict</div>
                <div className="m" style={{ marginTop: 4 }}>
                  {decision.conflictDetected ? 'Resolved (DENY > MASK > ALLOW)' : 'No conflict'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
