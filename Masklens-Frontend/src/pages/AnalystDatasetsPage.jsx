import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { classificationApi, extractApiError, policyApi } from '../services/api';
import { ACTION_CAPABILITIES } from '../permissions/rbac';
import { MaskBadge } from '../components/ui/SharedUI';
import { ArrowLeftIcon } from '../components/Icons';

export default function AnalystDatasetsPage({ mode = 'list' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { currentUser, roleId } = useAuth();

  const [columns, setColumns] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const [clsList, polList] = await Promise.all([
          classificationApi.listResults(),
          policyApi.listPolicies({ policyStatus: 'ACTIVE' }),
        ]);
        if (!cancelled) {
          setColumns(clsList);
          setPolicies(polList);
        }
      } catch (err) {
        if (!cancelled) {
          setError(extractApiError(err, 'Failed to load discovered datasets.').message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load().catch((err) => {
      if (!cancelled) {
        setError(extractApiError(err, 'Failed to load discovered datasets.').message);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const userPolicyByColId = useMemo(() => {
    const map = new Map();
    const userRoles = new Set((currentUser.roles || []).map((r) => String(r).toUpperCase()));
    for (const p of policies) {
      if (!userRoles.has(String(p.roleName || '').toUpperCase())) continue;
      const existing = map.get(p.columnClassificationId);
      if (!existing || p.accessType === 'DENY') {
        map.set(p.columnClassificationId, p);
      }
    }
    return map;
  }, [policies, currentUser.roles]);

  const datasets = useMemo(() => {
    const map = new Map();
    for (const col of columns) {
      const dsId = `${col.connectionId}__${col.tableName}`;
      if (!map.has(dsId)) {
        map.set(dsId, {
          id: dsId,
          connectionId: col.connectionId,
          schemaName: col.schemaName,
          tableName: col.tableName,
          columns: [],
          quarantinedCount: 0,
          activePolicyCount: 0,
        });
      }
      const ds = map.get(dsId);
      const pol = userPolicyByColId.get(col.id);
      if (col.isQuarantined) ds.quarantinedCount += 1;
      if (pol) ds.activePolicyCount += 1;
      ds.columns.push({
        ...col,
        effectiveAccess: col.isQuarantined ? 'QUARANTINED' : pol ? pol.accessType : 'DENY',
        strategyName: pol?.maskingStrategy?.strategyName || null,
      });
    }
    return Array.from(map.values());
  }, [columns, userPolicyByColId]);

  const canQuery = ACTION_CAPABILITIES.canRunSqlQueries(currentUser, roleId);

  if (loading) {
    return (
      <div className="bx" style={{ padding: 32, color: '#5F6B7E' }}>
        Loading backend-classified datasets...
      </div>
    );
  }

  if (error) {
    return (
      <div className="ml-banner-red">
        <span>{error}</span>
      </div>
    );
  }

  if (mode === 'detail') {
    const decodedId = decodeURIComponent(id || '');
    const ds = datasets.find((d) => d.id === decodedId || d.tableName === decodedId) || datasets[0];

    if (!ds) {
      return (
        <div className="bx" style={{ padding: 32, textAlign: 'center' }}>
          Dataset not found.{' '}
          <button type="button" className="btn sec" onClick={() => navigate('/datasets')}>
            Back to Datasets
          </button>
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
            onClick={() => navigate('/datasets')}
          >
            <ArrowLeftIcon size={15} />
            <span>Back to Datasets</span>
          </button>
        </div>

        <div className="ml-page-head">
          <div>
            <h1 className="ml-page-title m">
              {ds.connectionId}.{ds.schemaName}.{ds.tableName}
            </h1>
            <div className="ml-page-sub">
              {ds.columns.length} discovered columns · {ds.activePolicyCount} active policies for
              your roles · {ds.quarantinedCount} quarantined
            </div>
          </div>
          {canQuery && (
            <button
              type="button"
              className="btn pri"
              onClick={() =>
                navigate(
                  `/query?connectionId=${encodeURIComponent(ds.connectionId)}&table=${encodeURIComponent(ds.tableName)}`
                )
              }
            >
              Open in Query Workspace
            </button>
          )}
        </div>

        <div className="bx ml-table-scroll">
          <div className="hd" style={{ paddingBottom: 12 }}>
            <h2 className="t">Schema Classification &amp; Active Policy Rules</h2>
          </div>
          <div style={{ minWidth: 640 }}>
            <div className="row rh" style={{ gridTemplateColumns: '1.1fr .9fr 1.1fr .8fr 1fr' }}>
              <span>Column</span>
              <span>Type</span>
              <span>Classification</span>
              <span>Effective Policy</span>
              <span>Strategy / Status</span>
            </div>
            {ds.columns.map((col) => (
              <div
                key={col.id}
                className="row"
                style={{ gridTemplateColumns: '1.1fr .9fr 1.1fr .8fr 1fr' }}
              >
                <span className="m" style={{ fontWeight: 600 }}>
                  {col.columnName}
                </span>
                <span className="m" style={{ color: '#5F6B7E' }}>
                  {col.declaredType}
                </span>
                <span>
                  <MaskBadge mode={col.currentClassification} />
                </span>
                <span>
                  <MaskBadge mode={col.effectiveAccess} />
                </span>
                <span className="m" style={{ fontSize: 12.5, color: '#3B475C' }}>
                  {col.strategyName || col.reviewStatus}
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
          <h1 className="ml-page-title">Approved &amp; Discovered Datasets</h1>
          <div className="ml-page-sub">
            Live table registry from MaskLens classification metadata. Columns default to deny or
            quarantine until approved with an active policy.
          </div>
        </div>
        {canQuery && (
          <button type="button" className="btn pri" onClick={() => navigate('/query')}>
            Open Query Workspace
          </button>
        )}
      </div>

      {datasets.length === 0 ? (
        <div className="bx" style={{ padding: 28, color: '#5F6B7E' }}>
          No classified tables discovered yet. Run Schema Scan + PII Detection + Classification
          first.
        </div>
      ) : (
        <div className="ml-grid-3">
          {datasets.map((ds) => (
            <div
              key={ds.id}
              className="bx"
              style={{
                padding: '20px 22px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 14,
              }}
            >
              <div>
                <div className="m" style={{ fontSize: 15, fontWeight: 700, color: '#0B1F4B' }}>
                  <Link to={`/datasets/${encodeURIComponent(ds.id)}`}>
                    {ds.schemaName}.{ds.tableName}
                  </Link>
                </div>
                <div style={{ fontSize: 12.5, color: '#5F6B7E', marginTop: 4 }}>
                  Connection: <span className="m">{ds.connectionId}</span> · {ds.columns.length}{' '}
                  columns
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                  <MaskBadge mode={ds.activePolicyCount > 0 ? 'ACTIVE' : 'PENDING'} />
                  <span style={{ fontSize: 12.5, color: '#3B475C' }}>
                    {ds.activePolicyCount} authorized · {ds.quarantinedCount} quarantined
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                  onClick={() => navigate(`/datasets/${encodeURIComponent(ds.id)}`)}
                >
                  Columns ({ds.columns.length})
                </button>
                {canQuery && (
                  <button
                    type="button"
                    className="btn pri"
                    style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                    onClick={() =>
                      navigate(
                        `/query?connectionId=${encodeURIComponent(ds.connectionId)}&table=${encodeURIComponent(ds.tableName)}`
                      )
                    }
                  >
                    Query
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
