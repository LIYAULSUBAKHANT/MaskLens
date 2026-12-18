import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { databaseApi, extractApiError } from '../services/api';
import { MaskBadge, StatusDot } from '../components/ui/SharedUI';

export default function DatabaseHealthPage() {
  const [coreHealth, setCoreHealth] = useState(null);
  const [adaptersHealth, setAdaptersHealth] = useState([]);
  const [capabilitiesMap, setCapabilitiesMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [dbHealth, adapterListHealth] = await Promise.all([
        databaseApi.getHealth().catch((err) => extractApiError(err).raw || null),
        databaseApi.getAllAdaptersHealth(),
      ]);
      setCoreHealth(dbHealth);
      setAdaptersHealth(adapterListHealth);

      const capEntries = await Promise.all(
        adapterListHealth.map(async (item) => {
          try {
            const cap = await databaseApi.getAdapterCapabilities(item.connectionId);
            return [item.connectionId, cap];
          } catch {
            return [item.connectionId, null];
          }
        })
      );
      setCapabilitiesMap(Object.fromEntries(capEntries));
    } catch (err) {
      setError(extractApiError(err, 'Failed to check database health.').message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHealth();
  }, [loadHealth]);

  const healthyCount = adaptersHealth.filter((a) => a.connected).length;

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Database Health</h1>
          <div className="ml-page-sub">
            Live read-only connectivity, database engine versions, and privilege verification across allowlisted adapters.
          </div>
        </div>
        <button type="button" className="btn pri" onClick={loadHealth} disabled={loading}>
          {loading ? 'Checking...' : 'Run health check'}
        </button>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div className="bx ml-kpi-4">
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Bank SQLite Core</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6, color: coreHealth?.databases?.bank?.connected ? '#0F6A43' : '#B42318' }}>
            {coreHealth?.databases?.bank?.connected ? 'Connected (RO)' : 'Offline'}
          </div>
        </div>
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Metadata DB</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6, color: coreHealth?.databases?.metadata?.connected ? '#0F6A43' : '#B42318' }}>
            {coreHealth?.databases?.metadata?.connected ? 'Connected (RW)' : 'Offline'}
          </div>
        </div>
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Registered Adapters</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>{adaptersHealth.length}</div>
        </div>
        <div style={{ padding: '18px 22px' }}>
          <div className="lb">Healthy Adapters</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6, color: '#0F6A43' }}>{healthyCount}</div>
        </div>
      </div>

      <div className="bx ml-table-scroll">
        <div className="hd" style={{ paddingBottom: 12 }}>
          <h2 className="t">Adapter Health &amp; Capabilities</h2>
        </div>
        <div style={{ minWidth: 740 }}>
          <div className="row rh" style={{ gridTemplateColumns: '1.1fr .8fr 1fr .9fr 1fr 1fr' }}>
            <span>Connection</span>
            <span>Dialect</span>
            <span>Status</span>
            <span>Mode</span>
            <span>Version</span>
            <span>Checked At</span>
          </div>
          {loading ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>Probing database adapters...</div>
          ) : (
            adaptersHealth.map((item) => {
              const cap = capabilitiesMap[item.connectionId];
              return (
                <div
                  key={item.connectionId}
                  className="row"
                  style={{ gridTemplateColumns: '1.1fr .8fr 1fr .9fr 1fr 1fr' }}
                >
                  <Link to={`/connections/${encodeURIComponent(item.connectionId)}`} className="m" style={{ fontWeight: 600 }}>
                    {item.connectionId}
                  </Link>
                  <span className="m">{cap?.parserDialect || item.type}</span>
                  <span>
                    <StatusDot
                      label={item.connected ? 'Healthy' : 'Unreachable'}
                      color={item.connected ? '#16A34A' : '#DC2626'}
                    />
                  </span>
                  <span>
                    <MaskBadge mode={item.mode} />
                    <div style={{ fontSize: 11, color: '#5F6B7E', marginTop: 3 }}>
                      RO Priv: {item.privilegesVerifiedReadOnly === true ? 'Verified' : item.privilegesVerifiedReadOnly === false ? 'Failed' : 'N/A'}
                    </div>
                  </span>
                  <span className="m" style={{ fontSize: 12.5 }}>{item.databaseVersion || item.errorSummary || 'N/A'}</span>
                  <span style={{ fontSize: 12, color: '#5F6B7E' }}>
                    {item.checkedAt ? new Date(item.checkedAt).toLocaleTimeString() : '—'}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
