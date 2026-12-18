import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  accessRequestApi,
  classificationApi,
  databaseApi,
  extractApiError,
  formatEngineLabel,
  policyApi,
  queryApi,
} from '../services/api';
import { ACTION_CAPABILITIES } from '../permissions/rbac';
import { MaskBadge, Modal } from '../components/ui/SharedUI';
import {
  PlayIcon,
  LockIcon,
  AlertTriangleIcon,
  SearchIcon,
  ShieldIcon,
  CheckIcon,
} from '../components/Icons';

function inferDialectInfo(connectionId, capabilities) {
  if (capabilities) {
    return {
      dialect: capabilities.parserDialect,
      parameterStyle: capabilities.parameterStyle,
      placeholderHint:
        capabilities.parameterStyle === 'DOLLAR_NUMBERED' ? '$1, $2, ...' : '?, ?, ...',
      defaultSchema: capabilities.defaultSchema,
    };
  }
  const lower = String(connectionId || 'saffron_bank').toLowerCase();
  if (lower.includes('pg') || lower.includes('postgres')) {
    return {
      dialect: 'PostgreSQL',
      parameterStyle: 'DOLLAR_NUMBERED',
      placeholderHint: '$1, $2, ...',
      defaultSchema: 'public',
    };
  }
  if (lower.includes('mysql')) {
    return {
      dialect: 'MySQL',
      parameterStyle: 'QUESTION_MARK',
      placeholderHint: '?, ?, ...',
      defaultSchema: 'masklens_mysql_bank',
    };
  }
  return {
    dialect: 'SQLite',
    parameterStyle: 'QUESTION_MARK',
    placeholderHint: '?, ?, ...',
    defaultSchema: 'main',
  };
}

export default function QueryWorkspacePage() {
  const { currentUser } = useAuth();
  const { queryHistory, setQueryHistory, savedQueries, setSavedQueries } = useAppState();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();

  const initialConn = searchParams.get('connectionId') || 'saffron_bank';
  const initialTable = searchParams.get('table') || searchParams.get('dataset') || 'customers';

  const [tab, setTab] = useState('Editor');
  const [connections, setConnections] = useState([initialConn]);
  const [connectionId, setConnectionId] = useState(initialConn);
  const [capabilitiesMap, setCapabilitiesMap] = useState({});
  const [schemaRows, setSchemaRows] = useState([]);
  const [activePolicies, setActivePolicies] = useState([]);
  const [metaLoading, setMetaLoading] = useState(true);

  const [selectedTable, setSelectedTable] = useState(initialTable);
  const [sql, setSql] = useState(`SELECT cust_nm, emailid, mob_no\nFROM ${initialTable}\nLIMIT 10`);
  const [paramsText, setParamsText] = useState('[]');

  const [validating, setValidating] = useState(false);
  const [running, setRunning] = useState(false);
  const [validationState, setValidationState] = useState(null);
  const [execState, setExecState] = useState(null);
  const [resultFilter, setResultFilter] = useState('');

  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [reqTable, setReqTable] = useState(initialTable);
  const [reqColumn, setReqColumn] = useState('');
  const [reqLevel, setReqLevel] = useState('MASK');
  const [reqDuration, setReqDuration] = useState(60);
  const [requestReason, setRequestReason] = useState('Analytical reporting verification');
  const [reqSubmitting, setReqSubmitting] = useState(false);

  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');

  const canManageDs = ACTION_CAPABILITIES.canManageConnections(currentUser);

  const loadWorkspaceMetadata = useCallback(async () => {
    setMetaLoading(true);
    try {
      const [clsRes, polRes] = await Promise.allSettled([
        classificationApi.listResults(),
        policyApi.listPolicies({ policyStatus: 'ACTIVE' }),
      ]);

      const clsList = clsRes.status === 'fulfilled' ? clsRes.value : [];
      const polList = polRes.status === 'fulfilled' ? polRes.value : [];
      setSchemaRows(clsList);
      setActivePolicies(polList);

      const discoveredConns = Array.from(
        new Set(['saffron_bank', ...clsList.map((c) => c.connectionId).filter(Boolean)])
      );

      if (canManageDs) {
        try {
          const adapters = await databaseApi.listAdapters();
          const adapterIds = adapters.map((a) => a.connectionId).filter(Boolean);
          const merged = Array.from(new Set([...adapterIds, ...discoveredConns]));
          setConnections(merged);

          const capEntries = await Promise.all(
            merged.map(async (id) => {
              try {
                const cap = await databaseApi.getAdapterCapabilities(id);
                return [id, cap];
              } catch {
                return [id, null];
              }
            })
          );
          setCapabilitiesMap(Object.fromEntries(capEntries));
        } catch {
          setConnections(discoveredConns);
        }
      } else {
        setConnections(discoveredConns);
      }
    } finally {
      setMetaLoading(false);
    }
  }, [canManageDs]);

  useEffect(() => {
    void loadWorkspaceMetadata().catch(() => {
      setMetaLoading(false);
    });
  }, [loadWorkspaceMetadata]);

  const tablesForConnection = useMemo(() => {
    const filtered = schemaRows.filter((c) => c.connectionId === connectionId);
    const map = new Map();
    for (const col of filtered) {
      if (!map.has(col.tableName)) {
        map.set(col.tableName, []);
      }
      map.get(col.tableName).push(col);
    }
    return map;
  }, [schemaRows, connectionId]);

  const tableNames = useMemo(() => Array.from(tablesForConnection.keys()), [tablesForConnection]);

  useEffect(() => {
    if (tableNames.length > 0 && !tablesForConnection.has(selectedTable)) {
      const nextTbl = tableNames.includes('customers') ? 'customers' : tableNames[0];
      setSelectedTable(nextTbl);
    }
  }, [tableNames, tablesForConnection, selectedTable]);

  const columnsForTable = tablesForConnection.get(selectedTable) || [];

  const getSuggestedPresetColumns = useCallback(
    (tblName, colsList) => {
      if (colsList.length > 0) {
        const selectable = colsList.filter((c) => !c.isQuarantined);
        const pool = selectable.length > 0 ? selectable : colsList;
        const projCols = pool.slice(0, 3).map((c) => c.columnName);
        const filterCol =
          colsList.find((c) => /email|pan|aadhaar|card|mob|phone/i.test(c.columnName))
            ?.columnName ||
          colsList[colsList.length - 1]?.columnName ||
          projCols[0];
        return { projCols, filterCol, updateCol: projCols[0] };
      }
      const lower = String(connectionId || '').toLowerCase();
      if (lower.includes('mysql')) {
        return {
          projCols: ['customer_full_name', 'primary_email', 'mobile_number'],
          filterCol: 'primary_email',
          updateCol: 'customer_full_name',
        };
      }
      if (lower.includes('pg') || lower.includes('postgres')) {
        return {
          projCols: ['full_name', 'email', 'mob_no'],
          filterCol: 'email',
          updateCol: 'full_name',
        };
      }
      return {
        projCols: tblName === 'customers' ? ['cust_nm', 'emailid', 'mob_no'] : ['*'],
        filterCol: 'emailid',
        updateCol: 'cust_nm',
      };
    },
    [connectionId]
  );

  const policyByColId = useMemo(() => {
    const map = new Map();
    const userRoles = new Set((currentUser.roles || []).map((r) => String(r).toUpperCase()));
    for (const p of activePolicies) {
      if (!userRoles.has(String(p.roleName || '').toUpperCase())) continue;
      const existing = map.get(p.columnClassificationId);
      if (!existing || p.accessType === 'DENY') {
        map.set(p.columnClassificationId, p);
      }
    }
    return map;
  }, [activePolicies, currentUser.roles]);

  const dialectInfo = inferDialectInfo(connectionId, capabilitiesMap[connectionId]);

  const parseParameters = () => {
    const trimmed = paramsText.trim();
    if (!trimmed || trimmed === '[]') return [];
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      throw new Error('Parameters must be a JSON array (e.g., ["value1", 10]).');
    }
    return parsed;
  };

  const handleValidate = async (overrideSql) => {
    const queryToRun = typeof overrideSql === 'string' ? overrideSql : sql;
    let parsedParams = [];
    try {
      parsedParams = parseParameters();
    } catch (err) {
      setValidationState({
        ok: false,
        code: 'INVALID_PARAMETERS',
        message: err.message,
      });
      return;
    }

    setValidating(true);
    setValidationState(null);
    try {
      const data = await queryApi.validate({
        sql: queryToRun,
        parameters: parsedParams,
        connectionId,
      });
      setValidationState({ ok: true, ...data });
    } catch (err) {
      const parsed = extractApiError(err, 'Query validation failed.');
      setValidationState({
        ok: false,
        code: parsed.code,
        message: parsed.message,
        clause: parsed.clause,
        decisionReasonCode: parsed.decisionReasonCode,
      });
    } finally {
      setValidating(false);
    }
  };

  const handleExecute = async (overrideSql) => {
    const queryToRun = typeof overrideSql === 'string' ? overrideSql : sql;
    let parsedParams = [];
    try {
      parsedParams = parseParameters();
    } catch (err) {
      setExecState({
        ok: false,
        code: 'INVALID_PARAMETERS',
        title: 'Invalid bind parameters',
        message: err.message,
      });
      return;
    }

    setRunning(true);
    setExecState(null);
    try {
      const data = await queryApi.execute({
        sql: queryToRun,
        parameters: parsedParams,
        connectionId,
      });
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const cols =
        rows.length > 0
          ? Object.keys(rows[0])
          : (data.queryMetadata?.resolvedProjections || []).map((p) => p.outputField);

      setExecState({
        ok: true,
        rows,
        columns: cols,
        summary: data.summary,
        queryMetadata: data.queryMetadata,
        explainMyMask: data.explainMyMask || [],
      });

      setQueryHistory((prev) => [
        {
          id: `Q-${Date.now().toString().slice(-5)}`,
          sql: queryToRun,
          when: 'Just now',
          duration: `${data.queryMetadata?.executionMs ?? 0} ms`,
          rows: rows.length,
          status: 'Completed',
          connectionId,
        },
        ...prev,
      ]);
    } catch (err) {
      const parsed = extractApiError(err, 'Query execution failed.');
      const titleMap = {
        INFERENCE_PROTECTION_REJECTED: 'Blocked by SQL Inference Protection',
        QUARANTINED_COLUMN: 'Blocked: Quarantined Column',
        POLICY_DENIED: 'Blocked by Masking Policy',
        INVALID_SQL: 'SQL Syntax Rejected',
        UNSUPPORTED_QUERY: 'Unsupported SQL Construct',
        READ_ONLY_OPERATION_REQUIRED: 'Write Statement Blocked (Read-Only Gateway)',
        MULTIPLE_STATEMENTS_NOT_ALLOWED: 'Multiple Statements Rejected',
        UNKNOWN_TABLE: 'Unknown Table',
        UNKNOWN_COLUMN: 'Unknown Column',
      };
      setExecState({
        ok: false,
        code: parsed.code,
        clause: parsed.clause,
        decisionReasonCode: parsed.decisionReasonCode,
        title: titleMap[parsed.code] || `Query Rejected (${parsed.code})`,
        message: parsed.message,
      });

      setQueryHistory((prev) => [
        {
          id: `Q-${Date.now().toString().slice(-5)}`,
          sql: queryToRun,
          when: 'Just now',
          duration: '0 ms',
          rows: 0,
          status: 'Rejected',
          connectionId,
          error: parsed.code,
        },
        ...prev,
      ]);
    } finally {
      setRunning(false);
    }
  };

  const handleSubmitAccessRequest = async () => {
    if (!reqTable.trim() || !reqColumn.trim() || requestReason.trim().length < 5) {
      showToast('Enter table, column, and at least 5 characters for justification.', {
        type: 'error',
      });
      return;
    }
    setReqSubmitting(true);
    try {
      await accessRequestApi.create({
        connectionId,
        schemaName: dialectInfo.defaultSchema,
        tableName: reqTable.trim(),
        columnName: reqColumn.trim(),
        requestedAccessLevel: reqLevel,
        justification: requestReason.trim(),
        requestedDurationMinutes: Number(reqDuration) || 60,
      });
      setRequestModalOpen(false);
      showToast('Temporary access request submitted for approval.');
    } catch (err) {
      const parsed = extractApiError(err, 'Failed to submit access request.');
      showToast(parsed.message, { type: 'error' });
    } finally {
      setReqSubmitting(false);
    }
  };

  const filteredRows = useMemo(() => {
    if (!execState?.ok) return [];
    const q = resultFilter.trim().toLowerCase();
    if (!q) return execState.rows;
    return execState.rows.filter((r) =>
      Object.values(r).some((v) =>
        String(v ?? '')
          .toLowerCase()
          .includes(q)
      )
    );
  }, [execState, resultFilter]);

  const lineCount = Math.max(5, sql.split('\n').length);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">SQL Query Workspace</h1>
          <div className="ml-page-sub">
            Dry-run validate and execute read-only <span className="m">SELECT</span> queries on
            allowlisted connections. Dynamic masking &amp; inference protection are enforced by the
            gateway.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn sec"
            onClick={() => {
              setSaveTitle(`Query ${savedQueries.length + 1}`);
              setSaveModalOpen(true);
            }}
          >
            Save query
          </button>
          <button
            type="button"
            className="btn sec"
            disabled={validating || running}
            onClick={() => handleValidate()}
          >
            <ShieldIcon size={14} />
            <span>{validating ? 'Validating...' : 'Validate (Dry-Run)'}</span>
          </button>
          <button
            type="button"
            className="btn pri"
            disabled={running || validating}
            onClick={() => handleExecute()}
          >
            <PlayIcon size={14} />
            <span>{running ? 'Executing...' : 'Execute query'}</span>
          </button>
        </div>
      </div>

      {/* Live Gateway Dialect & Connection Banner */}
      <div className="ml-banner-info" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 10 }}>
        <span>
          Connection <b className="m">{connectionId}</b> · Dialect <b>{dialectInfo.dialect}</b> ·
          Bind placeholder <span className="m">{dialectInfo.placeholderHint}</span> · Default row
          cap <b>100</b> (max 500)
        </span>
        <span className="tech" style={{ background: '#E9F7EF', color: '#0F6A43' }}>
          Live Gateway Active
        </span>
      </div>

      <div className="ml-tabs">
        {[
          'Editor',
          `History (${queryHistory.length})`,
          `Saved queries (${savedQueries.length})`,
        ].map((label) => {
          const key = label.split(' ')[0];
          return (
            <button
              key={key}
              type="button"
              className={`ml-tab ${tab === key ? 'active' : ''}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          );
        })}
      </div>

      {tab === 'Editor' && (
        <div className="ml-split-tree">
          {/* Left Connection & Schema Explorer */}
          <div
            className="bx"
            style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <div>
              <label
                className="fl"
                htmlFor="qw-conn"
                style={{ fontSize: 11.5, textTransform: 'uppercase' }}
              >
                Allowlisted Connection
              </label>
              <select
                id="qw-conn"
                className="in sel-native"
                style={{ height: 36 }}
                value={connectionId}
                onChange={(e) => {
                  const nextConn = e.target.value;
                  setConnectionId(nextConn);
                  setValidationState(null);
                  setExecState(null);
                  const nextRows = schemaRows.filter((c) => c.connectionId === nextConn);
                  const nextTbl = nextRows.some((c) => c.tableName === 'customers')
                    ? 'customers'
                    : nextRows[0]?.tableName || 'customers';
                  const nextCols = nextRows.filter((c) => c.tableName === nextTbl);
                  const lower = String(nextConn || '').toLowerCase();
                  const defaultCols =
                    nextCols.length > 0
                      ? (nextCols.filter((c) => !c.isQuarantined).length > 0
                          ? nextCols.filter((c) => !c.isQuarantined)
                          : nextCols
                        )
                          .slice(0, 3)
                          .map((c) => c.columnName)
                      : lower.includes('mysql')
                        ? ['customer_full_name', 'primary_email', 'mobile_number']
                        : lower.includes('pg') || lower.includes('postgres')
                          ? ['full_name', 'email', 'mob_no']
                          : ['cust_nm', 'emailid', 'mob_no'];
                  setSelectedTable(nextTbl);
                  setSql(`SELECT ${defaultCols.join(', ')}\nFROM ${nextTbl}\nLIMIT 10`);
                  setParamsText('[]');
                }}
              >
                {connections.map((id) => (
                  <option key={id} value={id}>
                    {id} ({formatEngineLabel(capabilitiesMap[id]?.type, id)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                className="fl"
                htmlFor="qw-table"
                style={{ fontSize: 11.5, textTransform: 'uppercase' }}
              >
                Discovered Tables ({tableNames.length})
              </label>
              <select
                id="qw-table"
                className="in sel-native"
                style={{ height: 36 }}
                value={selectedTable}
                onChange={(e) => setSelectedTable(e.target.value)}
              >
                {tableNames.length === 0 ? (
                  <option value={selectedTable}>
                    {metaLoading ? 'Loading schema...' : selectedTable}
                  </option>
                ) : (
                  tableNames.map((tbl) => (
                    <option key={tbl} value={tbl}>
                      {tbl}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: '#5F6B7E',
                textTransform: 'uppercase',
                marginTop: 2,
              }}
            >
              Columns ({columnsForTable.length})
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                maxHeight: 280,
                overflowY: 'auto',
              }}
            >
              {columnsForTable.map((col) => {
                const activePol = policyByColId.get(col.id);
                const badgeLabel = col.isQuarantined
                  ? 'QUARANTINED'
                  : activePol
                    ? activePol.accessType
                    : 'DENY';
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => {
                      setSql((s) => {
                        if (s.toLowerCase().includes('select ')) {
                          return s.includes(col.columnName)
                            ? s
                            : s.replace(/select\s+/i, `SELECT ${col.columnName}, `);
                        }
                        return `SELECT ${col.columnName}\nFROM ${selectedTable}\nLIMIT 10`;
                      });
                    }}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: 0,
                      background: '#F8FAFC',
                      cursor: 'pointer',
                      fontSize: 12,
                      textAlign: 'left',
                      gap: 6,
                    }}
                    title={`${col.declaredType} · ${col.currentClassification} (${col.reviewStatus})`}
                  >
                    <span
                      className="m"
                      style={{
                        color: col.isQuarantined ? '#B42318' : '#0F1B33',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {col.columnName}
                    </span>
                    {badgeLabel === 'QUARANTINED' || badgeLabel === 'DENY' ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <LockIcon size={12} style={{ color: '#B42318' }} />
                        <MaskBadge mode={badgeLabel} />
                      </span>
                    ) : (
                      <MaskBadge mode={badgeLabel} />
                    )}
                  </button>
                );
              })}
            </div>

            <div style={{ borderTop: '1px solid #EEF1F6', paddingTop: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#5F6B7E', marginBottom: 6 }}>
                Gateway Verification Presets
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 30, fontSize: 12, justifyContent: 'flex-start' }}
                  onClick={() => {
                    const { projCols } = getSuggestedPresetColumns(selectedTable, columnsForTable);
                    const q = `SELECT ${projCols.join(', ')}\nFROM ${selectedTable}\nLIMIT 10`;
                    setSql(q);
                    setParamsText('[]');
                  }}
                >
                  Load masked customer query
                </button>
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 30, fontSize: 12, justifyContent: 'flex-start' }}
                  onClick={() => {
                    const { projCols, filterCol } = getSuggestedPresetColumns(
                      selectedTable,
                      columnsForTable
                    );
                    const placeholder =
                      dialectInfo.parameterStyle === 'DOLLAR_NUMBERED' ? '$1' : '?';
                    const q = `SELECT ${projCols.slice(0, 2).join(', ')}\nFROM ${selectedTable}\nWHERE ${filterCol} = ${placeholder}\nLIMIT 5`;
                    setSql(q);
                    setParamsText(
                      String(connectionId).toLowerCase().includes('mysql')
                        ? '["neha.mysql@example.test"]'
                        : String(connectionId).toLowerCase().includes('pg') ||
                            String(connectionId).toLowerCase().includes('postgres')
                          ? '["rohan.synth@example.test"]'
                          : '["arun@example.com"]'
                    );
                  }}
                >
                  Load WHERE inference test
                </button>
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 30, fontSize: 12, justifyContent: 'flex-start' }}
                  onClick={() => {
                    const { updateCol } = getSuggestedPresetColumns(selectedTable, columnsForTable);
                    const q = `UPDATE ${selectedTable} SET ${updateCol} = 'Tamper'`;
                    setSql(q);
                    setParamsText('[]');
                  }}
                >
                  Load write statement block
                </button>
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 30, fontSize: 12, justifyContent: 'flex-start' }}
                  onClick={() => {
                    setReqTable(selectedTable);
                    setReqColumn(columnsForTable[0]?.columnName || '');
                    setRequestModalOpen(true);
                  }}
                >
                  Request column access
                </button>
              </div>
            </div>
          </div>

          {/* Right Editor + Validation + Results */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
            <div className="bx" style={{ overflow: 'hidden' }}>
              <div
                style={{
                  padding: '10px 16px',
                  borderBottom: '1px solid #EEF1F6',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  background: '#F8FAFC',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 12.5, fontWeight: 600, color: '#5F6B7E' }}>
                  SQL Editor ({dialectInfo.dialect}) · Read-only explicit-column SELECT
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn sec"
                    style={{ height: 30, padding: '0 10px', fontSize: 12.5 }}
                    onClick={() => {
                      setSql('');
                      setValidationState(null);
                      setExecState(null);
                    }}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className="btn sec"
                    style={{ height: 30, padding: '0 12px', fontSize: 12.5 }}
                    disabled={validating || running}
                    onClick={() => handleValidate()}
                  >
                    {validating ? 'Validating...' : 'Validate'}
                  </button>
                  <button
                    type="button"
                    className="btn pri"
                    style={{ height: 30, padding: '0 12px', fontSize: 12.5 }}
                    disabled={running || validating}
                    onClick={() => handleExecute()}
                  >
                    {running ? 'Running...' : 'Execute'}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', background: '#fff' }}>
                <div
                  aria-hidden="true"
                  className="m"
                  style={{
                    padding: '14px 10px',
                    background: '#F8FAFC',
                    borderRight: '1px solid #EEF1F6',
                    color: '#6B778B',
                    textAlign: 'right',
                    userSelect: 'none',
                    lineHeight: '22px',
                    minWidth: 40,
                  }}
                >
                  {Array.from({ length: lineCount }, (_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  value={sql}
                  onChange={(e) => setSql(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleExecute().catch((err) => {
                        const parsed = extractApiError(err, 'Query execution failed.');
                        setExecState({
                          ok: false,
                          code: parsed.code,
                          title: 'Query Execution Failed',
                          message: parsed.message,
                        });
                      });
                    }
                  }}
                  rows={Math.max(5, lineCount)}
                  aria-label="SQL query editor"
                  className="m"
                  style={{
                    flex: 1,
                    border: 0,
                    outline: 0,
                    padding: '14px 16px',
                    fontSize: 13.5,
                    lineHeight: '22px',
                    color: '#0F1B33',
                    resize: 'vertical',
                    width: '100%',
                  }}
                />
              </div>

              <div
                style={{
                  padding: '10px 16px',
                  borderTop: '1px solid #EEF1F6',
                  background: '#F8FAFC',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <label
                  htmlFor="qw-params"
                  style={{ fontSize: 12.5, fontWeight: 600, color: '#5F6B7E' }}
                >
                  Bind Parameters (JSON array, {dialectInfo.placeholderHint}):
                </label>
                <input
                  id="qw-params"
                  className="in m"
                  value={paramsText}
                  onChange={(e) => setParamsText(e.target.value)}
                  placeholder='[] or ["value1"]'
                  style={{ flex: 1, minWidth: 200, height: 32, fontSize: 12.5 }}
                />
              </div>
            </div>

            {/* Dry-Run Validation Output */}
            {validationState && (
              <div
                className={validationState.ok ? 'ml-banner-green' : 'ml-banner-red'}
                style={{ flexDirection: 'column', gap: 10, alignItems: 'stretch' }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      fontSize: 14.5,
                    }}
                  >
                    {validationState.ok ? <CheckIcon size={17} /> : <AlertTriangleIcon size={17} />}
                    <span>
                      Dry-Run Validation:{' '}
                      {validationState.ok ? 'ACCEPTED' : `REJECTED (${validationState.code})`}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <span className="tech badge-neutral">dryRun: true</span>
                    <span className="tech badge-neutral">executedAgainstDatabase: false</span>
                  </div>
                </div>

                {!validationState.ok ? (
                  <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                    {validationState.message}
                    {validationState.clause ? ` · Clause: ${validationState.clause}` : ''}
                    {validationState.decisionReasonCode
                      ? ` · Reason: ${validationState.decisionReasonCode}`
                      : ''}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 13 }}>
                      Tables:{' '}
                      <span className="m">
                        {(validationState.resolvedTables || []).map((t) => t.tableName).join(', ')}
                      </span>{' '}
                      · Projections: <b>{validationState.resolvedProjections?.length ?? 0}</b> ·
                      Masked: <b>{validationState.securityValidation?.maskedProjections ?? 0}</b> ·
                      Non-projection clauses checked:{' '}
                      <b>
                        {validationState.securityValidation?.evaluatedNonProjectionColumns ?? 0}
                      </b>
                    </div>
                    {Array.isArray(validationState.policyDecisions) &&
                      validationState.policyDecisions.length > 0 && (
                        <div className="bx" style={{ background: '#fff', padding: 10 }}>
                          {validationState.policyDecisions.map((pd, i) => (
                            <div
                              key={`${pd.clause}-${pd.tableName}-${pd.columnName}-${i}`}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '5px 4px',
                                borderTop: i === 0 ? 0 : '1px solid #EEF1F6',
                                fontSize: 12.5,
                                gap: 8,
                                flexWrap: 'wrap',
                              }}
                            >
                              <span className="m">
                                [{pd.clause}] {pd.tableName}.{pd.columnName}
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <MaskBadge mode={pd.classification} />
                                <MaskBadge mode={pd.decision} />
                                <span style={{ color: '#5F6B7E' }}>{pd.reasonCode}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                  </div>
                )}
              </div>
            )}

            {/* Execution Error Banner */}
            {execState && !execState.ok && (
              <div
                className="ml-banner-red"
                style={{ flexDirection: 'column', gap: 8, alignItems: 'stretch' }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      fontSize: 15,
                    }}
                  >
                    <AlertTriangleIcon size={18} />
                    <span>{execState.title}</span>
                  </div>
                  {(execState.code === 'POLICY_DENIED' ||
                    execState.code === 'QUARANTINED_COLUMN' ||
                    execState.code === 'INFERENCE_PROTECTION_REJECTED') && (
                    <button
                      type="button"
                      className="btn sec"
                      style={{ height: 32, padding: '0 12px' }}
                      onClick={() => {
                        setReqTable(selectedTable);
                        setReqColumn(columnsForTable[0]?.columnName || '');
                        setRequestModalOpen(true);
                      }}
                    >
                      Request access
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>{execState.message}</div>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                  Code: <span className="m">{execState.code}</span>
                  {execState.clause ? ` · Clause: ${execState.clause}` : ''}
                  {execState.decisionReasonCode
                    ? ` · Policy Reason: ${execState.decisionReasonCode}`
                    : ''}
                </div>
              </div>
            )}

            {/* Live Masked Query Results */}
            {execState?.ok && (
              <>
                <div className="bx ml-table-scroll">
                  <div
                    className="hd"
                    style={{ paddingBottom: 12, flexWrap: 'wrap', gap: 10, background: '#fff' }}
                  >
                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}
                    >
                      <h2 className="t">Results ({filteredRows.length} rows)</h2>
                      <MaskBadge mode="MASK" />
                      <span style={{ fontSize: 12.5, color: '#5F6B7E' }}>
                        {execState.queryMetadata?.executionMs ?? 0} ms ·{' '}
                        {execState.summary?.allowedColumns ?? 0} allow ·{' '}
                        {execState.summary?.maskedColumns ?? 0} masked ·{' '}
                        {execState.summary?.deniedColumns ?? 0} omitted
                        {execState.queryMetadata?.truncatedByLimit ? ' · Truncated by limit' : ''}
                      </span>
                    </div>
                    <div style={{ position: 'relative', width: 220 }}>
                      <SearchIcon
                        size={15}
                        style={{
                          position: 'absolute',
                          left: 10,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: '#5F6B7E',
                        }}
                      />
                      <input
                        className="in"
                        value={resultFilter}
                        onChange={(e) => setResultFilter(e.target.value)}
                        placeholder="Filter results..."
                        style={{ height: 34, paddingLeft: 32, fontSize: 13 }}
                      />
                    </div>
                  </div>

                  {execState.columns.length === 0 ? (
                    <div style={{ padding: '24px 22px', textAlign: 'center', color: '#5F6B7E' }}>
                      No authorized columns returned.
                    </div>
                  ) : (
                    <div style={{ minWidth: 620 }}>
                      <div
                        className="row rh"
                        style={{
                          gridTemplateColumns: `repeat(${execState.columns.length}, minmax(120px, 1fr))`,
                        }}
                      >
                        {execState.columns.map((col) => (
                          <span key={col} className="m">
                            {col}
                          </span>
                        ))}
                      </div>
                      {filteredRows.length === 0 ? (
                        <div
                          style={{ padding: '24px 22px', textAlign: 'center', color: '#5F6B7E' }}
                        >
                          {execState.rows.length === 0
                            ? 'Query succeeded and returned 0 rows.'
                            : `No rows match "${resultFilter}".`}
                        </div>
                      ) : (
                        filteredRows.map((row, idx) => (
                          <div
                            key={idx}
                            className="row"
                            style={{
                              gridTemplateColumns: `repeat(${execState.columns.length}, minmax(120px, 1fr))`,
                            }}
                          >
                            {execState.columns.map((col) => (
                              <span key={col} className="m" style={{ fontSize: 12.5 }}>
                                {row[col] === null || row[col] === undefined
                                  ? 'null'
                                  : String(row[col])}
                              </span>
                            ))}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Explain My Mask Breakdown for Executed Columns */}
                {Array.isArray(execState.explainMyMask) && execState.explainMyMask.length > 0 && (
                  <div className="bx ml-table-scroll">
                    <div className="hd" style={{ paddingBottom: 12 }}>
                      <h2 className="t">Explain My Mask (Executed Projections)</h2>
                    </div>
                    <div style={{ minWidth: 600 }}>
                      <div className="row rh" style={{ gridTemplateColumns: '1fr .8fr 1.1fr 2fr' }}>
                        <span>Field</span>
                        <span>Decision</span>
                        <span>Strategy</span>
                        <span>Explanation</span>
                      </div>
                      {execState.explainMyMask.map((ex, i) => (
                        <div
                          key={`${ex.fieldName || ex.columnName}-${i}`}
                          className="row"
                          style={{ gridTemplateColumns: '1fr .8fr 1.1fr 2fr' }}
                        >
                          <span className="m" style={{ fontWeight: 600 }}>
                            {ex.fieldName || ex.columnName}
                          </span>
                          <span>
                            <MaskBadge mode={ex.decision} />
                          </span>
                          <span className="m" style={{ fontSize: 12.5 }}>
                            {ex.strategyName || '—'}
                          </span>
                          <span style={{ fontSize: 12.5, color: '#3B475C' }}>
                            {ex.explanation || ex.reasonCode}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'History' && (
        <div className="bx ml-table-scroll">
          <div className="hd" style={{ paddingBottom: 12 }}>
            <h2 className="t">Session Query History</h2>
          </div>
          <div style={{ minWidth: 660 }}>
            <div
              className="row rh"
              style={{ gridTemplateColumns: '.7fr 2fr .7fr .8fr .8fr 110px' }}
            >
              <span>ID</span>
              <span>SQL</span>
              <span>Rows</span>
              <span>Duration</span>
              <span>Status</span>
              <span>Action</span>
            </div>
            {queryHistory.length === 0 ? (
              <div style={{ padding: '24px 22px', color: '#5F6B7E' }}>
                No queries run in this session yet.
              </div>
            ) : (
              queryHistory.map((qh) => (
                <div
                  key={qh.id}
                  className="row"
                  style={{ gridTemplateColumns: '.7fr 2fr .7fr .8fr .8fr 110px' }}
                >
                  <span className="m">{qh.id}</span>
                  <span
                    className="m"
                    style={{
                      fontSize: 12.5,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {qh.sql}
                  </span>
                  <span>{qh.rows}</span>
                  <span style={{ color: '#5F6B7E' }}>{qh.duration || qh.when}</span>
                  <span>
                    <MaskBadge mode={qh.status} />
                  </span>
                  <button
                    type="button"
                    className="btn sec"
                    style={{ height: 30, padding: '0 10px', fontSize: 12.5 }}
                    onClick={() => {
                      setSql(qh.sql);
                      setTab('Editor');
                    }}
                  >
                    Load
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'Saved' && (
        <div className="bx ml-table-scroll">
          <div className="hd" style={{ paddingBottom: 12 }}>
            <h2 className="t">Saved queries</h2>
          </div>
          <div style={{ minWidth: 600 }}>
            <div className="row rh" style={{ gridTemplateColumns: '1.2fr 2fr .8fr 110px' }}>
              <span>Name</span>
              <span>SQL</span>
              <span>Updated</span>
              <span>Action</span>
            </div>
            {savedQueries.map((sq) => (
              <div
                key={sq.id}
                className="row"
                style={{ gridTemplateColumns: '1.2fr 2fr .8fr 110px' }}
              >
                <span style={{ fontWeight: 600 }}>{sq.name}</span>
                <span
                  className="m"
                  style={{
                    fontSize: 12.5,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {sq.sql}
                </span>
                <span style={{ color: '#5F6B7E' }}>{sq.updated}</span>
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 30, padding: '0 10px', fontSize: 12.5 }}
                  onClick={() => {
                    setSql(sq.sql);
                    setTab('Editor');
                  }}
                >
                  Load
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Request Temporary Access Modal (POST /api/access-requests) */}
      <Modal
        open={requestModalOpen}
        onClose={() => setRequestModalOpen(false)}
        title="Request Temporary Column Access"
        subtitle="Time-limited grants still respect quarantine and explicit DENY policies."
        footer={
          <>
            <button type="button" className="btn sec" onClick={() => setRequestModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn pri"
              disabled={reqSubmitting}
              onClick={handleSubmitAccessRequest}
            >
              {reqSubmitting ? 'Submitting...' : 'Submit request'}
            </button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="req-tbl">
                Table
              </label>
              <input
                id="req-tbl"
                className="in m"
                value={reqTable}
                onChange={(e) => setReqTable(e.target.value)}
              />
            </div>
            <div>
              <label className="fl" htmlFor="req-col">
                Column
              </label>
              <input
                id="req-col"
                className="in m"
                value={reqColumn}
                onChange={(e) => setReqColumn(e.target.value)}
                placeholder="e.g. cust_nm"
              />
            </div>
          </div>
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="req-lvl">
                Requested Level
              </label>
              <select
                id="req-lvl"
                className="in sel-native"
                value={reqLevel}
                onChange={(e) => setReqLevel(e.target.value)}
              >
                <option value="MASK">MASK (Masked projection)</option>
                <option value="ALLOW">ALLOW (Full visibility)</option>
              </select>
            </div>
            <div>
              <label className="fl" htmlFor="req-dur">
                Duration (minutes)
              </label>
              <input
                id="req-dur"
                type="number"
                min={5}
                max={1440}
                className="in"
                value={reqDuration}
                onChange={(e) => setReqDuration(Number(e.target.value))}
              />
            </div>
          </div>
          <div>
            <label className="fl" htmlFor="req-reason">
              Business justification
            </label>
            <textarea
              id="req-reason"
              className="ta"
              rows={3}
              value={requestReason}
              onChange={(e) => setRequestReason(e.target.value)}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        title="Save query"
        footer={
          <>
            <button type="button" className="btn sec" onClick={() => setSaveModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn pri"
              onClick={() => {
                if (!saveTitle.trim()) return;
                setSavedQueries((prev) => [
                  { id: `sq-${Date.now()}`, name: saveTitle.trim(), sql, updated: 'Just now' },
                  ...prev,
                ]);
                setSaveModalOpen(false);
                showToast(`Saved "${saveTitle.trim()}"`);
              }}
            >
              Save
            </button>
          </>
        }
      >
        <label className="fl" htmlFor="sq-name">
          Query title
        </label>
        <input
          id="sq-name"
          className="in"
          value={saveTitle}
          onChange={(e) => setSaveTitle(e.target.value)}
        />
      </Modal>
    </>
  );
}
