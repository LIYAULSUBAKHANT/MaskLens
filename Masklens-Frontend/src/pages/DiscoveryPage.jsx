import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  classificationApi,
  extractApiError,
  formatEngineLabel,
  loadDatasourceOptions,
  piiApi,
  schemaApi,
} from '../services/api';
import { ACTION_CAPABILITIES, hasPermission } from '../permissions/rbac';
import { MaskBadge, Modal } from '../components/ui/SharedUI';
import { CompassIcon, PlayIcon } from '../components/Icons';

export default function DiscoveryPage() {
  const { currentUser } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState('Tables');
  const [connections, setConnections] = useState([
    { connectionId: 'saffron_bank', type: 'sqlite' },
  ]);
  const [connectionId, setConnectionId] = useState('saffron_bank');

  const [latestScan, setLatestScan] = useState(null);
  const [tables, setTables] = useState([]);
  const [relationships, setRelationships] = useState([]);
  const [indexes, setIndexes] = useState([]);

  const [piiSummary, setPiiSummary] = useState(null);
  const [piiResults, setPiiResults] = useState([]);

  const [selectedTableModal, setSelectedTableModal] = useState(null);
  const [tableColumns, setTableColumns] = useState([]);
  const [loadingCols, setLoadingCols] = useState(false);

  const [loading, setLoading] = useState(true);
  const [scanningSchema, setScanningSchema] = useState(false);
  const [scanningPii, setScanningPii] = useState(false);
  const [runningClassification, setRunningClassification] = useState(false);
  const [error, setError] = useState('');

  const canManageDs = ACTION_CAPABILITIES.canManageConnections(currentUser);
  const canScan = hasPermission(currentUser, 'SCHEMA_SCAN');

  const loadDiscovery = useCallback(async (targetConn) => {
    setLoading(true);
    setError('');
    try {
      const opts = await loadDatasourceOptions({ canManageConnections: canManageDs });
      if (opts.length > 0) setConnections(opts);

      const [scanRes, tblRes, relRes, idxRes, piiSumRes, piiResList] = await Promise.allSettled([
        schemaApi.getLatest(targetConn),
        schemaApi.listTables(targetConn),
        schemaApi.listRelationships(targetConn),
        schemaApi.listIndexes(targetConn),
        piiApi.getSummary(targetConn),
        piiApi.listResults({ connectionId: targetConn }),
      ]);

      setLatestScan(scanRes.status === 'fulfilled' ? scanRes.value : null);
      setTables(tblRes.status === 'fulfilled' ? tblRes.value?.tables || [] : []);
      setRelationships(relRes.status === 'fulfilled' ? relRes.value?.relationships || [] : []);
      setIndexes(idxRes.status === 'fulfilled' ? idxRes.value?.indexes || [] : []);
      setPiiSummary(piiSumRes.status === 'fulfilled' ? piiSumRes.value : null);
      setPiiResults(piiResList.status === 'fulfilled' ? piiResList.value?.data || [] : []);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load discovery metadata.').message);
    } finally {
      setLoading(false);
    }
  }, [canManageDs]);

  useEffect(() => {
    loadDiscovery(connectionId);
  }, [connectionId, loadDiscovery]);

  const handleRunSchemaScan = async () => {
    setScanningSchema(true);
    try {
      const scan = await schemaApi.triggerScan(connectionId);
      showToast(`Schema scan #${scan.id} completed (${scan.tables} tables, ${scan.columns} columns)`);
      await loadDiscovery(connectionId);
    } catch (err) {
      showToast(extractApiError(err, 'Schema scan failed.').message, { type: 'error' });
    } finally {
      setScanningSchema(false);
    }
  };

  const handleRunPiiScan = async () => {
    setScanningPii(true);
    try {
      const run = await piiApi.triggerScan({ connectionId });
      showToast(`PII detection run #${run.runId} analyzed ${run.analyzedColumns} columns (${run.candidateColumns} candidates)`);
      await loadDiscovery(connectionId);
    } catch (err) {
      showToast(extractApiError(err, 'PII detection failed.').message, { type: 'error' });
    } finally {
      setScanningPii(false);
    }
  };

  const handleRunClassification = async () => {
    setRunningClassification(true);
    try {
      const summary = await classificationApi.runClassification({ connectionId });
      showToast(`Classification run #${summary.runId ?? ''} completed (${summary.quarantinedCount ?? 0} quarantined)`);
    } catch (err) {
      showToast(extractApiError(err, 'Classification run failed.').message, { type: 'error' });
    } finally {
      setRunningClassification(false);
    }
  };

  const handleInspectColumns = async (tbl) => {
    setSelectedTableModal(tbl);
    setLoadingCols(true);
    try {
      const res = await schemaApi.listTableColumns(tbl.tableName, connectionId);
      setTableColumns(res?.columns || []);
    } catch (err) {
      showToast(extractApiError(err, 'Failed to load table columns.').message, { type: 'error' });
      setTableColumns([]);
    } finally {
      setLoadingCols(false);
    }
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Schema &amp; PII Discovery</h1>
          <div className="ml-page-sub">
            Discover read-only tables, keys, indexes, and aggregate PII evidence without storing raw customer values.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="sel-native"
            aria-label="Target connection"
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
              connections.find((c) => c.connectionId === connectionId)?.type || latestScan?.databaseType,
              connectionId
            )}
          />
          {canScan && (
            <>
              <button type="button" className="btn sec" disabled={scanningSchema} onClick={handleRunSchemaScan}>
                <CompassIcon size={15} />
                <span>{scanningSchema ? 'Scanning schema...' : 'Run Schema Scan'}</span>
              </button>
              <button type="button" className="btn sec" disabled={scanningPii} onClick={handleRunPiiScan}>
                <PlayIcon size={14} />
                <span>{scanningPii ? 'Detecting PII...' : 'Run PII Detection'}</span>
              </button>
              <button type="button" className="btn pri" disabled={runningClassification} onClick={handleRunClassification}>
                <span>{runningClassification ? 'Classifying...' : 'Run Classification'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="ml-banner-red">
          <span>{error}</span>
        </div>
      )}

      <div className="bx ml-kpi-4">
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Latest Scan ID</div>
          <div className="m" style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            {latestScan?.id ? `#${latestScan.id}` : 'None'}
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 2 }}>
            Version {latestScan?.schemaVersion ?? '—'}
          </div>
        </div>
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">Discovered Tables / Columns</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            {latestScan?.tables ?? tables.length} / {latestScan?.columns ?? '—'}
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 2 }}>
            {relationships.length} FKs · {indexes.length} indexes
          </div>
        </div>
        <div style={{ padding: '18px 22px', borderRight: '1px solid #EEF1F6' }}>
          <div className="lb">PII Candidates</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            {piiSummary?.candidateColumns ?? piiResults.length}
          </div>
          <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 2 }}>
            {piiSummary ? `${piiSummary.highConfidenceCount} HIGH · ${piiSummary.mediumConfidenceCount} MED · ${piiSummary.lowConfidenceCount} LOW` : 'Aggregate evidence only'}
          </div>
        </div>
        <div style={{ padding: '18px 22px' }}>
          <div className="lb">Schema Fingerprint</div>
          <div className="m" style={{ fontSize: 12.5, fontWeight: 600, marginTop: 8, wordBreak: 'break-all' }}>
            {latestScan?.schemaFingerprint ? `${latestScan.schemaFingerprint.slice(0, 20)}...` : 'N/A'}
          </div>
        </div>
      </div>

      <div className="ml-tabs">
        {[
          `Tables (${tables.length})`,
          `PII Evidence (${piiResults.length})`,
          `Relationships (${relationships.length})`,
          `Indexes (${indexes.length})`,
        ].map((lbl) => {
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

      {loading ? (
        <div className="bx" style={{ padding: 28, color: '#5F6B7E' }}>Loading schema &amp; PII discovery records...</div>
      ) : (
        <>
          {tab === 'Tables' && (
            <div className="bx ml-table-scroll">
              <div style={{ minWidth: 640 }}>
                <div className="row rh" style={{ gridTemplateColumns: '1.4fr .8fr .8fr .8fr 120px' }}>
                  <span>Table</span><span>Object Type</span><span>WITHOUT ROWID</span><span>STRICT</span><span>Inspect</span>
                </div>
                {tables.map((t) => (
                  <div key={t.tableName} className="row" style={{ gridTemplateColumns: '1.4fr .8fr .8fr .8fr 120px' }}>
                    <span className="m" style={{ fontWeight: 600 }}>{t.tableName}</span>
                    <span className="m">{t.objectType}</span>
                    <span>{t.isWithoutRowid ? 'Yes' : 'No'}</span>
                    <span>{t.isStrict ? 'Yes' : 'No'}</span>
                    <button
                      type="button"
                      className="btn sec"
                      style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                      onClick={() => handleInspectColumns(t)}
                    >
                      Columns
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'PII' && (
            <div className="bx ml-table-scroll">
              <div style={{ minWidth: 740 }}>
                <div className="row rh" style={{ gridTemplateColumns: '1fr 1fr 1fr .8fr .9fr 1.2fr' }}>
                  <span>Table</span><span>Column</span><span>Candidate PII</span><span>Confidence</span><span>Validated Ratio</span><span>Methods</span>
                </div>
                {piiResults.map((r, i) => (
                  <div key={`${r.tableName}-${r.columnName}-${r.candidatePiiType}-${i}`} className="row" style={{ gridTemplateColumns: '1fr 1fr 1fr .8fr .9fr 1.2fr' }}>
                    <span className="m">{r.tableName}</span>
                    <span className="m" style={{ fontWeight: 600 }}>{r.columnName}</span>
                    <span className="m">{r.candidatePiiType}</span>
                    <span><MaskBadge mode={r.confidenceLevel} /></span>
                    <span className="m">{r.validatedMatchCount}/{r.sampleCount} ({Math.round((r.matchRatio || 0) * 100)}%)</span>
                    <span className="m" style={{ fontSize: 12 }}>{(r.detectionMethods || []).join(', ')}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'Relationships' && (
            <div className="bx ml-table-scroll">
              <div style={{ minWidth: 640 }}>
                <div className="row rh" style={{ gridTemplateColumns: '1.2fr 1fr 1.2fr 1fr .8fr' }}>
                  <span>Source Table</span><span>Source Column</span><span>Referenced Table</span><span>Referenced Column</span><span>Resolved</span>
                </div>
                {relationships.map((fk, idx) => (
                  <div key={`${fk.sourceTable}-${fk.sourceColumn}-${idx}`} className="row" style={{ gridTemplateColumns: '1.2fr 1fr 1.2fr 1fr .8fr' }}>
                    <span className="m">{fk.sourceTable}</span>
                    <span className="m">{fk.sourceColumn}</span>
                    <span className="m">{fk.referencedTable}</span>
                    <span className="m">{fk.referencedColumn || '—'}</span>
                    <span><MaskBadge mode={fk.isResolved ? 'VALID' : 'PENDING'} /></span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'Indexes' && (
            <div className="bx ml-table-scroll">
              <div style={{ minWidth: 640 }}>
                <div className="row rh" style={{ gridTemplateColumns: '1fr 1.4fr .7fr 1.6fr' }}>
                  <span>Table</span><span>Index Name</span><span>Unique</span><span>Indexed Columns</span>
                </div>
                {indexes.map((ix, idx) => (
                  <div key={`${ix.tableName}-${ix.indexName}-${idx}`} className="row" style={{ gridTemplateColumns: '1fr 1.4fr .7fr 1.6fr' }}>
                    <span className="m">{ix.tableName}</span>
                    <span className="m" style={{ fontWeight: 600 }}>{ix.indexName}</span>
                    <span>{ix.isUnique ? 'Yes' : 'No'}</span>
                    <span className="m" style={{ fontSize: 12 }}>
                      {(ix.indexedColumns || []).map((c) => c.columnName || `#${c.columnId}`).join(', ')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <Modal
        open={Boolean(selectedTableModal)}
        onClose={() => setSelectedTableModal(null)}
        title={`Columns in ${selectedTableModal?.tableName || ''}`}
        subtitle="Schema metadata only (raw business records are never displayed here)."
        maxWidth={640}
      >
        {loadingCols ? (
          <div style={{ color: '#5F6B7E' }}>Loading column metadata...</div>
        ) : (
          <div className="bx ml-table-scroll">
            <div style={{ minWidth: 500 }}>
              <div className="row rh" style={{ gridTemplateColumns: '1.2fr 1fr .7fr .7fr' }}>
                <span>Column</span><span>Declared Type</span><span>PK</span><span>NOT NULL</span>
              </div>
              {tableColumns.map((col) => (
                <div key={col.columnName} className="row" style={{ gridTemplateColumns: '1.2fr 1fr .7fr .7fr' }}>
                  <span className="m" style={{ fontWeight: 600 }}>{col.columnName}</span>
                  <span className="m">{col.declaredType}</span>
                  <span>{col.primaryKeyPosition > 0 ? `#${col.primaryKeyPosition}` : '—'}</span>
                  <span>{col.isNotNull ? 'Yes' : 'No'}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
