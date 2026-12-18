import { getMetadataDatabase } from '../../config/database';
import {
  CandidatePiiType,
  ColumnSchemaContext,
  ConfidenceLevel,
  DetectionErrorRecord,
  DetectionMethod,
  EvidenceSummary,
  PiiDetectionAggregateStats,
  PiiDetectionFilter,
  PiiDetectionResultRecord,
  PiiDetectionRunSummary,
  ReviewStatus,
} from './pii-detection.types';

interface SchemaScanMetaRow {
  id: number;
  connection_id?: string;
  schema_name?: string;
  status: string;
  table_count: number;
  column_count: number;
}

interface SchemaColumnMetaRow {
  table_name: string;
  object_type: 'table' | 'view';
  column_name: string;
  declared_type: string;
  is_not_null: number;
  primary_key_position: number;
}

interface SchemaFkMetaRow {
  source_table: string;
  source_column: string;
  referenced_table: string;
}

interface PiiDetectionRunRow {
  id: number;
  schema_scan_id: number;
  connection_id?: string;
  schema_name?: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  sample_limit: number;
  started_at: string;
  completed_at: string | null;
  total_tables: number;
  total_columns: number;
  analyzed_columns: number;
  candidate_columns: number;
  detection_errors: string;
}

interface PiiDetectionResultRow {
  id: number;
  detection_run_id: number;
  connection_id?: string;
  schema_name?: string;
  table_name: string;
  column_name: string;
  candidate_pii_type: CandidatePiiType;
  sample_count: number;
  regex_match_count: number;
  validated_match_count: number;
  match_ratio: number;
  confidence_score: number;
  confidence_level: ConfidenceLevel;
  detection_methods: string;
  evidence_summary: string;
  review_status: ReviewStatus;
  created_at: string;
  updated_at: string;
}

function mapRunRow(row: PiiDetectionRunRow): PiiDetectionRunSummary {
  let detectionErrors: DetectionErrorRecord[];
  try {
    detectionErrors = JSON.parse(row.detection_errors) as DetectionErrorRecord[];
  } catch {
    detectionErrors = [];
  }

  return {
    runId: row.id,
    schemaScanId: row.schema_scan_id,
    connectionId: row.connection_id ?? 'saffron_bank',
    schemaName: row.schema_name ?? 'main',
    status: row.status,
    sampleLimit: row.sample_limit,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    totalTables: row.total_tables,
    totalColumns: row.total_columns,
    analyzedColumns: row.analyzed_columns,
    candidateColumns: row.candidate_columns,
    detectionErrors,
  };
}

function mapResultRow(row: PiiDetectionResultRow): PiiDetectionResultRecord {
  let detectionMethods: DetectionMethod[];
  try {
    detectionMethods = JSON.parse(row.detection_methods) as DetectionMethod[];
  } catch {
    detectionMethods = [];
  }

  let evidenceSummary: EvidenceSummary;
  try {
    evidenceSummary = JSON.parse(row.evidence_summary) as EvidenceSummary;
  } catch {
    evidenceSummary = {
      columnNameSignal: false,
      nameSignalStrength: 'NONE',
      compatibleDeclaredType: false,
      relevantSchemaContext: false,
      sampleCount: row.sample_count,
      regexMatchCount: row.regex_match_count,
      validatedMatchCount: row.validated_match_count,
      regexMatchRatio: 0,
      validatorSuccessRatio: row.match_ratio,
      samplingStrategy: 'BOUNDED_DISTINCT_SUBQUERY',
      coverageNote: 'Evidence summary unavailable.',
      limitations: null,
    };
  }

  return {
    id: row.id,
    detectionRunId: row.detection_run_id,
    connectionId: row.connection_id ?? 'saffron_bank',
    schemaName: row.schema_name ?? 'main',
    tableName: row.table_name,
    columnName: row.column_name,
    candidatePiiType: row.candidate_pii_type,
    sampleCount: row.sample_count,
    regexMatchCount: row.regex_match_count,
    validatedMatchCount: row.validated_match_count,
    matchRatio: row.match_ratio,
    confidenceScore: row.confidence_score,
    confidenceLevel: row.confidence_level,
    detectionMethods,
    evidenceSummary,
    reviewStatus: row.review_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function loadSchemaContextForDetection(
  requestedScanId?: number,
  connectionId?: string
): {
  schemaScanId: number;
  connectionId: string;
  schemaName: string;
  totalTables: number;
  totalColumns: number;
  columns: ColumnSchemaContext[];
} | null {
  const metadataDb = getMetadataDatabase();
  const normalizedConn = connectionId?.trim() || undefined;

  const scanRow =
    requestedScanId !== undefined
      ? metadataDb
          .prepare<[number], SchemaScanMetaRow>(
            `SELECT id, connection_id, schema_name, status, table_count, column_count
             FROM schema_scans
             WHERE id = ? AND status = 'COMPLETED'
             LIMIT 1`
          )
          .get(requestedScanId)
      : normalizedConn
        ? metadataDb
            .prepare<[string], SchemaScanMetaRow>(
              `SELECT id, connection_id, schema_name, status, table_count, column_count
               FROM schema_scans
               WHERE status = 'COMPLETED' AND connection_id = ? COLLATE NOCASE
               ORDER BY id DESC
               LIMIT 1`
            )
            .get(normalizedConn)
        : metadataDb
            .prepare<[], SchemaScanMetaRow>(
              `SELECT id, connection_id, schema_name, status, table_count, column_count
               FROM schema_scans
               WHERE status = 'COMPLETED'
               ORDER BY id DESC
               LIMIT 1`
            )
            .get();

  if (!scanRow) {
    return null;
  }

  if (
    requestedScanId !== undefined &&
    normalizedConn &&
    (scanRow.connection_id ?? 'saffron_bank').toLowerCase() !== normalizedConn.toLowerCase()
  ) {
    return null;
  }

  const columnRows = metadataDb
    .prepare<[number], SchemaColumnMetaRow>(
      `SELECT t.table_name, t.object_type, c.column_name, c.declared_type, c.is_not_null, c.primary_key_position
       FROM schema_columns c
       INNER JOIN schema_tables t ON t.id = c.table_id
       WHERE t.scan_id = ?
       ORDER BY t.table_name, c.ordinal_position`
    )
    .all(scanRow.id);

  const fkRows = metadataDb
    .prepare<[number], SchemaFkMetaRow>(
      `SELECT source_table, source_column, referenced_table
       FROM schema_foreign_keys
       WHERE scan_id = ?`
    )
    .all(scanRow.id);

  const fkLookup = new Map<string, string>();
  for (const fk of fkRows) {
    fkLookup.set(
      `${fk.source_table.toLowerCase()}::${fk.source_column.toLowerCase()}`,
      fk.referenced_table
    );
  }

  const columns: ColumnSchemaContext[] = columnRows.map((row) => {
    const refTable =
      fkLookup.get(`${row.table_name.toLowerCase()}::${row.column_name.toLowerCase()}`) ?? null;
    return {
      tableName: row.table_name,
      objectType: row.object_type,
      columnName: row.column_name,
      declaredType: row.declared_type,
      isNotNull: row.is_not_null === 1,
      primaryKeyPosition: row.primary_key_position,
      isForeignKey: refTable !== null,
      referencedTable: refTable,
    };
  });

  return {
    schemaScanId: scanRow.id,
    connectionId: scanRow.connection_id ?? 'saffron_bank',
    schemaName: scanRow.schema_name ?? 'main',
    totalTables: scanRow.table_count,
    totalColumns: columns.length,
    columns,
  };
}

export function saveCompletedDetectionRun(params: {
  schemaScanId: number;
  connectionId?: string;
  schemaName?: string;
  sampleLimit: number;
  startedAt: string;
  completedAt: string;
  totalTables: number;
  totalColumns: number;
  analyzedColumns: number;
  results: readonly PiiDetectionResultRecord[];
  detectionErrors: readonly DetectionErrorRecord[];
}): PiiDetectionRunSummary {
  const metadataDb = getMetadataDatabase();

  const persistTx = metadataDb.transaction((): number => {
    const runRes = metadataDb
      .prepare<
        [number, string, string, string, number, string, string, number, number, number, number, string]
      >(
        `INSERT INTO pii_detection_runs (
          schema_scan_id,
          connection_id,
          schema_name,
          status,
          sample_limit,
          started_at,
          completed_at,
          total_tables,
          total_columns,
          analyzed_columns,
          candidate_columns,
          detection_errors
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.schemaScanId,
        params.connectionId ?? 'saffron_bank',
        params.schemaName ?? 'main',
        'COMPLETED',
        params.sampleLimit,
        params.startedAt,
        params.completedAt,
        params.totalTables,
        params.totalColumns,
        params.analyzedColumns,
        params.results.length,
        JSON.stringify(params.detectionErrors)
      );

    const runId = Number(runRes.lastInsertRowid);

    const insertResult = metadataDb.prepare<
      [
        number,
        string,
        string,
        string,
        number,
        number,
        number,
        number,
        number,
        string,
        string,
        string,
        string,
      ]
    >(
      `INSERT INTO pii_detection_results (
        detection_run_id,
        table_name,
        column_name,
        candidate_pii_type,
        sample_count,
        regex_match_count,
        validated_match_count,
        match_ratio,
        confidence_score,
        confidence_level,
        detection_methods,
        evidence_summary,
        review_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const r of params.results) {
      insertResult.run(
        runId,
        r.tableName,
        r.columnName,
        r.candidatePiiType,
        r.sampleCount,
        r.regexMatchCount,
        r.validatedMatchCount,
        r.matchRatio,
        r.confidenceScore,
        r.confidenceLevel,
        JSON.stringify(r.detectionMethods),
        JSON.stringify(r.evidenceSummary),
        r.reviewStatus
      );
    }

    return runId;
  });

  const runId = persistTx();
  const saved = findDetectionRunById(runId);
  if (!saved) {
    throw new Error('Failed to load persisted PII detection run.');
  }
  return saved;
}

export function saveFailedDetectionRun(params: {
  schemaScanId: number;
  connectionId?: string;
  schemaName?: string;
  sampleLimit: number;
  startedAt: string;
  completedAt: string;
  totalTables: number;
  totalColumns: number;
  detectionErrors: readonly DetectionErrorRecord[];
}): void {
  const metadataDb = getMetadataDatabase();
  metadataDb
    .prepare<[number, string, string, string, number, string, string, number, number, string]>(
      `INSERT INTO pii_detection_runs (
        schema_scan_id,
        connection_id,
        schema_name,
        status,
        sample_limit,
        started_at,
        completed_at,
        total_tables,
        total_columns,
        detection_errors
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.schemaScanId,
      params.connectionId ?? 'saffron_bank',
      params.schemaName ?? 'main',
      'FAILED',
      params.sampleLimit,
      params.startedAt,
      params.completedAt,
      params.totalTables,
      params.totalColumns,
      JSON.stringify(params.detectionErrors)
    );
}

export function findLatestCompletedDetectionRun(
  connectionId?: string
): PiiDetectionRunSummary | null {
  const metadataDb = getMetadataDatabase();
  const normalizedConn = connectionId?.trim();
  const row = normalizedConn
    ? metadataDb
        .prepare<[string], PiiDetectionRunRow>(
          `SELECT * FROM pii_detection_runs
           WHERE status = 'COMPLETED' AND connection_id = ? COLLATE NOCASE
           ORDER BY id DESC LIMIT 1`
        )
        .get(normalizedConn)
    : metadataDb
        .prepare<[], PiiDetectionRunRow>(
          `SELECT * FROM pii_detection_runs WHERE status = 'COMPLETED' ORDER BY id DESC LIMIT 1`
        )
        .get();
  return row ? mapRunRow(row) : null;
}

export function findDetectionRunById(runId: number): PiiDetectionRunSummary | null {
  const metadataDb = getMetadataDatabase();
  const row = metadataDb
    .prepare<[number], PiiDetectionRunRow>(
      `SELECT * FROM pii_detection_runs WHERE id = ? LIMIT 1`
    )
    .get(runId);
  return row ? mapRunRow(row) : null;
}

export function findAllDetectionRuns(connectionId?: string): PiiDetectionRunSummary[] {
  const metadataDb = getMetadataDatabase();
  const normalizedConn = connectionId?.trim();
  const rows = normalizedConn
    ? metadataDb
        .prepare<[string], PiiDetectionRunRow>(
          `SELECT * FROM pii_detection_runs WHERE connection_id = ? COLLATE NOCASE ORDER BY id DESC`
        )
        .all(normalizedConn)
    : metadataDb
        .prepare<[], PiiDetectionRunRow>(`SELECT * FROM pii_detection_runs ORDER BY id DESC`)
        .all();
  return rows.map(mapRunRow);
}

export function findDetectionResults(filter: PiiDetectionFilter): PiiDetectionResultRecord[] {
  const metadataDb = getMetadataDatabase();
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filter.connectionId !== undefined) {
    clauses.push('r.connection_id = ? COLLATE NOCASE');
    params.push(filter.connectionId);
  }
  if (filter.runId !== undefined) {
    clauses.push('res.detection_run_id = ?');
    params.push(filter.runId);
  }
  if (filter.tableName !== undefined) {
    clauses.push('LOWER(res.table_name) = LOWER(?)');
    params.push(filter.tableName);
  }
  if (filter.candidatePiiType !== undefined) {
    clauses.push('res.candidate_pii_type = ?');
    params.push(filter.candidatePiiType);
  }
  if (filter.confidenceLevel !== undefined) {
    clauses.push('res.confidence_level = ?');
    params.push(filter.confidenceLevel);
  }
  if (filter.reviewStatus !== undefined) {
    clauses.push('res.review_status = ?');
    params.push(filter.reviewStatus);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const sql = `
    SELECT res.*, r.connection_id, r.schema_name
    FROM pii_detection_results res
    INNER JOIN pii_detection_runs r ON r.id = res.detection_run_id
    ${whereSql}
    ORDER BY res.confidence_score DESC, res.table_name ASC, res.column_name ASC
  `;

  const rows = metadataDb.prepare<Array<string | number>, PiiDetectionResultRow>(sql).all(...params);
  return rows.map(mapResultRow);
}

export function buildDetectionAggregateStats(run: PiiDetectionRunSummary): PiiDetectionAggregateStats {
  const results = findDetectionResults({ runId: run.runId });

  const countsByPiiType: Record<string, number> = {};
  let highConfidenceCount = 0;
  let mediumConfidenceCount = 0;
  let lowConfidenceCount = 0;

  for (const r of results) {
    countsByPiiType[r.candidatePiiType] = (countsByPiiType[r.candidatePiiType] ?? 0) + 1;
    if (r.confidenceLevel === 'HIGH') {
      highConfidenceCount += 1;
    } else if (r.confidenceLevel === 'MEDIUM') {
      mediumConfidenceCount += 1;
    } else {
      lowConfidenceCount += 1;
    }
  }

  return {
    runId: run.runId,
    connectionId: run.connectionId,
    schemaName: run.schemaName,
    totalTables: run.totalTables,
    totalColumns: run.totalColumns,
    analyzedColumns: run.analyzedColumns,
    candidateColumns: run.candidateColumns,
    countsByPiiType,
    highConfidenceCount,
    mediumConfidenceCount,
    lowConfidenceCount,
    detectionErrorCount: run.detectionErrors.length,
  };
}
