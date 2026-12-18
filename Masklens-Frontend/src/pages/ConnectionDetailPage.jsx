import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { databaseApi, extractApiError, schemaApi } from '../services/api';
import { ACTION_CAPABILITIES } from '../permissions/rbac';
import { StatusDot, MaskBadge } from '../components/ui/SharedUI';
import { ArrowLeftIcon } from '../components/Icons';

export default function ConnectionDetailPage() {
  const { id } = useParams();
  const connectionId = decodeURIComponent(id || 'saffron_bank');
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState('Overview');
  const [health, setHealth] = useState(null);
  const [capabilities, setCapabilities] = useState(null);
  const [latestScan, setLatestScan] = useState(null);
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');

  const canScan = ACTION_CAPABILITIES.canRunDiscoveryScan(currentUser);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [hRes, capRes] = await Promise.all([
        databaseApi.getAdapterHealth(connectionId).catch((err) => {
          const parsed = extractApiError(err, 'Adapter unreachable');
          return (
            parsed.raw?.data || {
              connectionId,
              connected: false,
              mode: 'READ_ONLY',
              errorSummary: parsed.message,
            }
          );
        }),
        databaseApi.getAdapterCapabilities(connectionId),
      ]);
      setHealth(hRes);
      setCapabilities(capRes);

      if (canScan) {
        try {
          const [scanRes, tblRes] = await Promise.all([
            schemaApi.getLatest(connectionId),
            schemaApi.listTables(connectionId),
          ]);
          setLatestScan(scanRes);
          setTables(tblRes?.tables || []);
        } catch {
          setLatestScan(null);
          setTables([]);
        }
      }
    } catch (err) {
      setError(extractApiError(err, 'Failed to load adapter details.').message);
    } finally {
      setLoading(false);
    }
  }, [connectionId, canScan]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleScanNow = async () => {
    setScanning(true);
    try {
      const scan = await schemaApi.triggerScan(connectionId);
      setLatestScan(scan);
      const tblRes = await schemaApi.listTables(connectionId);
      setTables(tblRes?.tables || []);
      showToast(
        `Completed schema scan for ${connectionId} (${scan.tables} tables, ${scan.columns} columns)`
      );
    } catch (err) {
      showToast(extractApiError(err, 'Schema scan failed.').message, { type: 'error' });
    } finally {
      setScanning(false);
    }
  };

  if (loading) {
    return (
      <div className="bx" style={{ padding: 32, color: '#5F6B7E' }}>
        Loading adapter diagnostics for <span className="m">{connectionId}</span>...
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
          onClick={() => navigate('/connections')}
        >
          <ArrowLeftIcon size={15} />
          <span>Connections</span>
        </button>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div className="ml-page-head">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <h1 className="ml-page-title m" style={{ marginBottom: 0 }}>
              {connectionId}
            </h1>
            {capabilities && <MaskBadge mode={capabilities.parserDialect} />}
            <StatusDot
              label={health?.connected ? 'Connected (READ_ONLY)' : 'Disconnected'}
              color={health?.connected ? '#16A34A' : '#DC2626'}
            />
          </div>
          <div className="ml-page-sub m" style={{ marginTop: 6 }}>
            Engine: {capabilities?.type || health?.type || 'unknown'} · Schema:{' '}
            {capabilities?.defaultSchema || 'default'} · Version: {health?.databaseVersion || 'N/A'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn sec" onClick={loadDetail}>
            Refresh
          </button>
          {canScan && (
            <button type="button" className="btn pri" disabled={scanning} onClick={handleScanNow}>
              {scanning ? 'Scanning...' : 'Scan schema now'}
            </button>
          )}
        </div>
      </div>

      <div className="ml-tabs">
        {['Overview', 'Capabilities', 'Discovered Tables'].map((t) => (
          <button
            key={t}
            type="button"
            className={`ml-tab ${tab === t ? 'active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'Overview' && (
        <div className="bx ml-kpi-4">
          <div style={{ padding: '16px 20px', borderRight: '1px solid #EEF1F6' }}>
            <div className="lb">Read-Only Mode</div>
            <div style={{ fontSize: 20, fontWeight: 600, marginTop: 6 }}>
              {health?.mode || 'READ_ONLY'}
            </div>
          </div>
          <div style={{ padding: '16px 20px', borderRight: '1px solid #EEF1F6' }}>
            <div className="lb">DB Privileges Verified</div>
            <div style={{ fontSize: 20, fontWeight: 600, marginTop: 6 }}>
              {health?.privilegesVerifiedReadOnly === true
                ? 'Verified RO'
                : health?.privilegesVerifiedReadOnly === false
                  ? 'Write Privilege Warning'
                  : 'File/Driver RO'}
            </div>
          </div>
          <div style={{ padding: '16px 20px', borderRight: '1px solid #EEF1F6' }}>
            <div className="lb">Latest Scan Tables</div>
            <div style={{ fontSize: 20, fontWeight: 600, marginTop: 6 }}>
              {latestScan?.tables ?? '—'}
            </div>
          </div>
          <div style={{ padding: '16px 20px' }}>
            <div className="lb">Latest Scan Columns</div>
            <div style={{ fontSize: 20, fontWeight: 600, marginTop: 6 }}>
              {latestScan?.columns ?? '—'}
            </div>
          </div>
        </div>
      )}

      {tab === 'Capabilities' && capabilities && (
        <div className="bx" style={{ padding: '20px 24px' }}>
          <h2 className="t" style={{ marginBottom: 14 }}>
            Adapter Capabilities
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 12,
            }}
          >
            {Object.entries(capabilities).map(([k, v]) => (
              <div key={k} style={{ padding: 12, border: '1px solid #E3E8EF', borderRadius: 8 }}>
                <div className="lb">{k}</div>
                <div className="m" style={{ fontSize: 13.5, fontWeight: 600, marginTop: 4 }}>
                  {Array.isArray(v) ? v.join(', ') : String(v)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'Discovered Tables' && (
        <div className="bx ml-table-scroll">
          <div className="hd" style={{ paddingBottom: 12 }}>
            <h2 className="t">Discovered Tables ({tables.length})</h2>
          </div>
          {tables.length === 0 ? (
            <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>
              No schema scan recorded for this connection yet. Click &ldquo;Scan schema now&rdquo;
              to inspect tables.
            </div>
          ) : (
            <div style={{ minWidth: 580 }}>
              <div className="row rh" style={{ gridTemplateColumns: '1.5fr .8fr .8fr .8fr' }}>
                <span>Table Name</span>
                <span>Type</span>
                <span>Without ROWID</span>
                <span>Strict</span>
              </div>
              {tables.map((t) => (
                <div
                  key={t.tableName}
                  className="row"
                  style={{ gridTemplateColumns: '1.5fr .8fr .8fr .8fr' }}
                >
                  <span className="m" style={{ fontWeight: 600 }}>
                    {t.tableName}
                  </span>
                  <span className="m">{t.objectType}</span>
                  <span>{t.isWithoutRowid ? 'Yes' : 'No'}</span>
                  <span>{t.isStrict ? 'Yes' : 'No'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
