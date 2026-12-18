import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { databaseApi, extractApiError, schemaApi } from '../services/api';
import { ACTION_CAPABILITIES } from '../permissions/rbac';
import { MaskBadge, StatusDot } from '../components/ui/SharedUI';
import { PlusIcon, ShieldIcon } from '../components/Icons';

const TYPE_STYLES = {
  sqlite: { label: 'SQLite', bg: '#E9F7EF', color: '#0F6A43' },
  postgres: { label: 'PostgreSQL', bg: '#EAF0FB', color: '#1E40AF' },
  mysql: { label: 'MySQL', bg: '#FFF4E5', color: '#92400E' },
};

export default function ConnectionsPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [adapters, setAdapters] = useState([]);
  const [healthMap, setHealthMap] = useState({});
  const [coreHealth, setCoreHealth] = useState(null);
  const [scanMap, setScanMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [scanningId, setScanningId] = useState(null);
  const [error, setError] = useState('');

  const canScan = ACTION_CAPABILITIES.canRunDiscoveryScan(currentUser);

  const loadConnections = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [adapterList, healthList, dbHealth] = await Promise.all([
        databaseApi.listAdapters(),
        databaseApi.getAllAdaptersHealth(),
        databaseApi.getHealth(),
      ]);
      setAdapters(adapterList);
      setCoreHealth(dbHealth);
      const map = {};
      for (const h of healthList) {
        map[h.connectionId] = h;
      }
      setHealthMap(map);

      if (canScan && adapterList.length > 0) {
        const scanEntries = await Promise.all(
          adapterList.map(async (adapter) => {
            try {
              const scan = await schemaApi.getLatest(adapter.connectionId);
              return [adapter.connectionId, scan];
            } catch {
              return [adapter.connectionId, null];
            }
          })
        );
        setScanMap(Object.fromEntries(scanEntries));
      }
    } catch (err) {
      setError(extractApiError(err, 'Failed to load configured database adapters.').message);
    } finally {
      setLoading(false);
    }
  }, [canScan]);

  useEffect(() => {
    loadConnections();
  }, [loadConnections]);

  const handleScanConnection = async (connectionId) => {
    setScanningId(connectionId);
    try {
      const scan = await schemaApi.triggerScan(connectionId);
      setScanMap((prev) => ({ ...prev, [connectionId]: scan }));
      showToast(`Schema scan completed for ${connectionId} (${scan.tables} tables, ${scan.columns} columns)`);
    } catch (err) {
      showToast(extractApiError(err, 'Schema scan failed.').message, { type: 'error' });
    } finally {
      setScanningId(null);
    }
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Database Connections</h1>
          <div className="ml-page-sub">
            Server-allowlisted read-only database adapters managed through the MaskLens multi-database engine.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn sec" onClick={loadConnections} disabled={loading}>
            Refresh health
          </button>
          <button type="button" className="btn pri" onClick={() => navigate('/connections/new')}>
            <PlusIcon size={15} />
            <span>Connection guide</span>
          </button>
        </div>
      </div>

      <div className="ml-banner-info">
        <span>
          <ShieldIcon size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          Credentials are never exposed or accepted from the browser. Connections operate strictly in <b>READ_ONLY</b> mode.
        </span>
        {coreHealth?.databases && (
          <span className="m" style={{ fontSize: 12.5 }}>
            Metadata DB: {coreHealth.databases.metadata?.connected ? 'CONNECTED (RW)' : 'DOWN'}
          </span>
        )}
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div className="bx ml-table-scroll">
        <div className="hd" style={{ paddingBottom: 12 }}>
          <h2 className="t">Configured Adapters ({adapters.length})</h2>
          <span style={{ fontSize: 12.5, color: '#5F6B7E' }}>
            {Object.values(scanMap).filter(Boolean).length} / {adapters.length} datasources scanned
          </span>
        </div>
        <div style={{ minWidth: 820 }}>
          <div className="row rh" style={{ gridTemplateColumns: '1.1fr .8fr .85fr .9fr 1.15fr 1fr 1.05fr' }}>
            <span>Connection ID</span>
            <span>Engine</span>
            <span>Default Schema</span>
            <span>Health</span>
            <span>Version / Privileges</span>
            <span>Last Scan / Schema</span>
            <span>Actions</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>Checking adapter health...</div>
          ) : adapters.length === 0 ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>No allowlisted adapters configured.</div>
          ) : (
            adapters.map((adapter) => {
              const health = healthMap[adapter.connectionId];
              const scan = scanMap[adapter.connectionId];
              const style = TYPE_STYLES[adapter.type] || { label: adapter.type, bg: '#EEF1F6', color: '#3B475C' };
              const connected = Boolean(health?.connected);
              return (
                <div
                  key={adapter.connectionId}
                  className="row"
                  style={{ gridTemplateColumns: '1.1fr .8fr .85fr .9fr 1.15fr 1fr 1.05fr' }}
                >
                  <div>
                    <Link
                      to={`/connections/${encodeURIComponent(adapter.connectionId)}`}
                      className="m"
                      style={{ fontWeight: 700 }}
                    >
                      {adapter.connectionId}
                    </Link>
                    <div style={{ fontSize: 12, color: '#5F6B7E' }}>
                      {adapter.readOnlyEnforced ? 'Read-only enforced' : 'Unverified'}
                    </div>
                  </div>
                  <div>
                    <span className="tech" style={{ background: style.bg, color: style.color }}>
                      {style.label}
                    </span>
                  </div>
                  <span className="m">{adapter.defaultSchema}</span>
                  <div>
                    <StatusDot
                      label={connected ? 'Connected' : 'Unreachable'}
                      color={connected ? '#16A34A' : '#DC2626'}
                    />
                  </div>
                  <div style={{ fontSize: 12.5, color: '#3B475C' }}>
                    <div className="m">{health?.databaseVersion || 'N/A'}</div>
                    <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>
                      RO Privileges: {health?.privilegesVerifiedReadOnly === true ? 'Verified' : health?.privilegesVerifiedReadOnly === false ? 'Failed' : 'N/A'}
                    </div>
                  </div>
                  <div style={{ fontSize: 12, color: '#3B475C' }}>
                    {scan ? (
                      <>
                        <div className="m" style={{ fontWeight: 600 }}>
                          Scan #{scan.id} (v{scan.schemaVersion ?? 1})
                        </div>
                        <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>
                          {scan.tables} tables · {scan.columns} cols
                        </div>
                      </>
                    ) : (
                      <span style={{ color: '#5F6B7E' }}>Not scanned yet</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn sec"
                      style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                      onClick={() => navigate(`/connections/${encodeURIComponent(adapter.connectionId)}`)}
                    >
                      Inspect
                    </button>
                    {canScan && (
                      <button
                        type="button"
                        className="btn pri"
                        style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                        disabled={scanningId === adapter.connectionId}
                        onClick={() => handleScanConnection(adapter.connectionId)}
                      >
                        {scanningId === adapter.connectionId ? 'Scanning...' : 'Scan'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {adapters.some((a) => healthMap[a.connectionId]?.errorSummary) && (
        <div className="bx" style={{ padding: '18px 22px' }}>
          <h2 className="t" style={{ marginBottom: 10 }}>Adapter Diagnostics</h2>
          {adapters
            .filter((a) => healthMap[a.connectionId]?.errorSummary)
            .map((a) => (
              <div key={a.connectionId} style={{ fontSize: 13, color: '#B42318', marginBottom: 6 }}>
                <b className="m">{a.connectionId}</b>: {healthMap[a.connectionId].errorSummary}
              </div>
            ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10 }}>
        <MaskBadge mode="READ_ONLY" />
        <span style={{ fontSize: 12.5, color: '#5F6B7E', alignSelf: 'center' }}>
          All SQL queries and discovery scans run through read-only transactions/connections.
        </span>
      </div>
    </>
  );
}
