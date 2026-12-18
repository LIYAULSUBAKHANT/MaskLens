import { getBankDatabase } from '../../config/database';
import { resolveAllowlistedAdapter } from '../database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../database-adapters/database-adapter.types';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import { selectPiiCandidatesForColumns } from './pii-candidate-selector.service';
import { evaluateConfidenceScore } from './pii-confidence.service';
import {
  buildDetectionAggregateStats,
  findAllDetectionRuns,
  findDetectionResults,
  findDetectionRunById,
  findLatestCompletedDetectionRun,
  loadSchemaContextForDetection,
  saveCompletedDetectionRun,
  saveFailedDetectionRun,
} from './pii-detection.repository';
import {
  AggregatedEvidence,
  ConfidenceEvaluation,
  DetectionErrorRecord,
  PiiDetectionAggregateStats,
  PiiDetectionFilter,
  PiiDetectionResultRecord,
  PiiDetectionRunSummary,
} from './pii-detection.types';
import { aggregateColumnEvidence } from './pii-evidence.service';
import {
  DEFAULT_SAMPLE_LIMIT,
  inspectColumnSample,
  inspectColumnSampleForConnection,
  MAX_SAMPLE_LIMIT,
  MIN_SAMPLE_LIMIT,
} from './pii-sampling.service';

export interface StartPiiDetectionOptions {
  connectionId?: string;
  sampleLimit?: number;
  schemaScanId?: number;
  tables?: string[];
}

let isDetectionInProgress = false;

/**
 * Connection-scoped asynchronous PII detection scan supporting SQLite, PostgreSQL, and MySQL adapters.
 */
export async function startPiiDetectionScanForConnection(
  options: StartPiiDetectionOptions = {}
): Promise<PiiDetectionRunSummary> {
  if (isDetectionInProgress) {
    throw new ScanConflictError(
      'A PII detection scan is already running. Please wait for it to finish.'
    );
  }

  const sampleLimit = options.sampleLimit ?? DEFAULT_SAMPLE_LIMIT;
  if (
    !Number.isInteger(sampleLimit) ||
    sampleLimit < MIN_SAMPLE_LIMIT ||
    sampleLimit > MAX_SAMPLE_LIMIT
  ) {
    throw new InvalidInputError(
      `Invalid sampleLimit (${sampleLimit}). Expected an integer between ${MIN_SAMPLE_LIMIT} and ${MAX_SAMPLE_LIMIT}.`
    );
  }

  let targetConnectionFilter: string | undefined;
  if (options.connectionId !== undefined) {
    try {
      targetConnectionFilter = resolveAllowlistedAdapter(options.connectionId).getConnectionId();
    } catch (err) {
      if (err instanceof DatabaseAdapterError) {
        throw new InvalidInputError(err.message);
      }
      throw err;
    }
  }

  const schemaContext = loadSchemaContextForDetection(options.schemaScanId, targetConnectionFilter);
  if (!schemaContext) {
    throw new ResourceNotFoundError(
      options.schemaScanId !== undefined
        ? `Completed schema scan ${options.schemaScanId}${targetConnectionFilter ? ` for connection "${targetConnectionFilter}"` : ''} was not found.`
        : `No completed schema scan found${targetConnectionFilter ? ` for connection "${targetConnectionFilter}"` : ''}. Run POST /api/schema/scan first.`
    );
  }

  let targetColumns = schemaContext.columns;
  let targetTableCount = schemaContext.totalTables;

  if (options.tables && options.tables.length > 0) {
    const requestedLower = new Set(options.tables.map((t) => t.trim().toLowerCase()));
    const knownTables = new Set(schemaContext.columns.map((c) => c.tableName.toLowerCase()));
    for (const reqTbl of requestedLower) {
      if (!knownTables.has(reqTbl)) {
        throw new InvalidInputError(`Requested table "${reqTbl}" does not exist in schema scan.`);
      }
    }
    targetColumns = schemaContext.columns.filter((c) =>
      requestedLower.has(c.tableName.toLowerCase())
    );
    targetTableCount = requestedLower.size;
  }

  isDetectionInProgress = true;
  const startedAt = new Date().toISOString();
  const detectionErrors: DetectionErrorRecord[] = [];
  const candidateResults: PiiDetectionResultRecord[] = [];
  let analyzedColumns = 0;

  try {
    const selections = selectPiiCandidatesForColumns(targetColumns);

    for (const selection of selections) {
      const { column, candidates } = selection;
      if (column.objectType !== 'table') {
        continue;
      }
      analyzedColumns += 1;

      try {
        let bestCandidate: {
          evidence: AggregatedEvidence;
          confidence: ConfidenceEvaluation;
        } | null = null;

        await inspectColumnSampleForConnection(
          schemaContext.connectionId,
          schemaContext.schemaName,
          column.tableName,
          column.columnName,
          sampleLimit,
          (sampledValues, samplingStats) => {
            for (const signal of candidates) {
              const evidence = aggregateColumnEvidence(
                column,
                signal,
                sampledValues,
                samplingStats
              );
              const confidence = evaluateConfidenceScore(evidence);
              if (signal.isGenericProbe && evidence.validatedMatchCount === 0) {
                continue;
              }
              if (
                !bestCandidate ||
                confidence.confidenceScore > bestCandidate.confidence.confidenceScore ||
                (confidence.confidenceScore === bestCandidate.confidence.confidenceScore &&
                  evidence.validatedMatchCount > bestCandidate.evidence.validatedMatchCount)
              ) {
                bestCandidate = { evidence, confidence };
              }
            }
          }
        );

        if (bestCandidate !== null) {
          const chosen = bestCandidate as {
            evidence: AggregatedEvidence;
            confidence: ConfidenceEvaluation;
          };
          candidateResults.push({
            tableName: chosen.evidence.tableName,
            columnName: chosen.evidence.columnName,
            candidatePiiType: chosen.evidence.candidatePiiType,
            sampleCount: chosen.evidence.sampleCount,
            regexMatchCount: chosen.evidence.regexMatchCount,
            validatedMatchCount: chosen.evidence.validatedMatchCount,
            matchRatio: chosen.evidence.matchRatio,
            confidenceScore: chosen.confidence.confidenceScore,
            confidenceLevel: chosen.confidence.confidenceLevel,
            detectionMethods: chosen.evidence.detectionMethods,
            evidenceSummary: chosen.evidence.evidenceSummary,
            reviewStatus: 'PENDING_REVIEW',
          });
        }
      } catch {
        detectionErrors.push({
          tableName: column.tableName,
          columnName: column.columnName,
          errorCode: 'COLUMN_SAMPLING_ERROR',
          message: 'Failed to sample or evaluate column metadata safely.',
        });
      }
    }

    candidateResults.sort(
      (a, b) =>
        b.confidenceScore - a.confidenceScore ||
        a.tableName.localeCompare(b.tableName) ||
        a.columnName.localeCompare(b.columnName)
    );

    return saveCompletedDetectionRun({
      schemaScanId: schemaContext.schemaScanId,
      connectionId: schemaContext.connectionId,
      schemaName: schemaContext.schemaName,
      sampleLimit,
      startedAt,
      completedAt: new Date().toISOString(),
      totalTables: targetTableCount,
      totalColumns: targetColumns.length,
      analyzedColumns,
      results: candidateResults,
      detectionErrors,
    });
  } catch (err) {
    saveFailedDetectionRun({
      schemaScanId: schemaContext.schemaScanId,
      connectionId: schemaContext.connectionId,
      schemaName: schemaContext.schemaName,
      sampleLimit,
      startedAt,
      completedAt: new Date().toISOString(),
      totalTables: targetTableCount,
      totalColumns: targetColumns.length,
      detectionErrors: [
        ...detectionErrors,
        {
          tableName: '*',
          columnName: '*',
          errorCode: 'RUN_FAILED',
          message: 'Detection run aborted due to database or processing failure.',
        },
      ],
    });
    throw err;
  } finally {
    isDetectionInProgress = false;
  }
}

export function startPiiDetectionScan(options: StartPiiDetectionOptions = {}): PiiDetectionRunSummary {
  if (isDetectionInProgress) {
    throw new ScanConflictError(
      'A PII detection scan is already running. Please wait for it to finish.'
    );
  }

  const sampleLimit = options.sampleLimit ?? DEFAULT_SAMPLE_LIMIT;
  if (
    !Number.isInteger(sampleLimit) ||
    sampleLimit < MIN_SAMPLE_LIMIT ||
    sampleLimit > MAX_SAMPLE_LIMIT
  ) {
    throw new InvalidInputError(
      `Invalid sampleLimit (${sampleLimit}). Expected an integer between ${MIN_SAMPLE_LIMIT} and ${MAX_SAMPLE_LIMIT}.`
    );
  }

  const schemaContext = loadSchemaContextForDetection(options.schemaScanId);
  if (!schemaContext) {
    throw new ResourceNotFoundError(
      options.schemaScanId !== undefined
        ? `Completed schema scan ${options.schemaScanId} was not found.`
        : 'No completed schema scan found. Run POST /api/schema/scan first.'
    );
  }

  // Optional table filter validated strictly against discovered schema metadata
  let targetColumns = schemaContext.columns;
  let targetTableCount = schemaContext.totalTables;

  if (options.tables && options.tables.length > 0) {
    const requestedLower = new Set(options.tables.map((t) => t.trim().toLowerCase()));
    const knownTables = new Set(schemaContext.columns.map((c) => c.tableName.toLowerCase()));
    for (const reqTbl of requestedLower) {
      if (!knownTables.has(reqTbl)) {
        throw new InvalidInputError(`Requested table "${reqTbl}" does not exist in schema scan.`);
      }
    }
    targetColumns = schemaContext.columns.filter((c) =>
      requestedLower.has(c.tableName.toLowerCase())
    );
    targetTableCount = requestedLower.size;
  }

  // Verify bank DB connection is open and strictly read-only before starting
  const bankDb = getBankDatabase();
  if (!bankDb.open || !bankDb.readonly) {
    throw new Error('Safety violation: bank database connection must be open and read-only.');
  }

  isDetectionInProgress = true;
  const startedAt = new Date().toISOString();
  const detectionErrors: DetectionErrorRecord[] = [];
  const candidateResults: PiiDetectionResultRecord[] = [];
  let analyzedColumns = 0;

  try {
    const selections = selectPiiCandidatesForColumns(targetColumns);

    for (const selection of selections) {
      const { column, candidates } = selection;

      // Skip views if any exist unless explicitly scannable; here only inspect tables safely
      if (column.objectType !== 'table') {
        continue;
      }

      if (!bankDb.open || !bankDb.readonly) {
        throw new Error('Bank database connection became unavailable or lost read-only invariant.');
      }

      analyzedColumns += 1;

      try {
        let bestCandidate: {
          evidence: AggregatedEvidence;
          confidence: ConfidenceEvaluation;
        } | null = null;

        inspectColumnSample(
          column.tableName,
          column.columnName,
          sampleLimit,
          (sampledValues, samplingStats) => {
            for (const signal of candidates) {
              const evidence = aggregateColumnEvidence(
                column,
                signal,
                sampledValues,
                samplingStats
              );
              const confidence = evaluateConfidenceScore(evidence);

              // Ignore generic placeholder probes that yielded zero validated matches
              if (signal.isGenericProbe && evidence.validatedMatchCount === 0) {
                continue;
              }

              if (
                !bestCandidate ||
                confidence.confidenceScore > bestCandidate.confidence.confidenceScore ||
                (confidence.confidenceScore === bestCandidate.confidence.confidenceScore &&
                  evidence.validatedMatchCount > bestCandidate.evidence.validatedMatchCount)
              ) {
                bestCandidate = { evidence, confidence };
              }
            }
          }
        );

        if (bestCandidate !== null) {
          const chosen = bestCandidate as {
            evidence: AggregatedEvidence;
            confidence: ConfidenceEvaluation;
          };
          candidateResults.push({
            tableName: chosen.evidence.tableName,
            columnName: chosen.evidence.columnName,
            candidatePiiType: chosen.evidence.candidatePiiType,
            sampleCount: chosen.evidence.sampleCount,
            regexMatchCount: chosen.evidence.regexMatchCount,
            validatedMatchCount: chosen.evidence.validatedMatchCount,
            matchRatio: chosen.evidence.matchRatio,
            confidenceScore: chosen.confidence.confidenceScore,
            confidenceLevel: chosen.confidence.confidenceLevel,
            detectionMethods: chosen.evidence.detectionMethods,
            evidenceSummary: chosen.evidence.evidenceSummary,
            reviewStatus: 'PENDING_REVIEW',
          });
        }
      } catch (colErr) {
        // Isolate single-column errors so remaining columns still complete unless DB itself failed
        if (!bankDb.open || !bankDb.readonly) {
          throw colErr;
        }
        detectionErrors.push({
          tableName: column.tableName,
          columnName: column.columnName,
          errorCode: 'COLUMN_SAMPLING_ERROR',
          message: 'Failed to sample or evaluate column metadata safely.',
        });
      }
    }

    candidateResults.sort(
      (a, b) =>
        b.confidenceScore - a.confidenceScore ||
        a.tableName.localeCompare(b.tableName) ||
        a.columnName.localeCompare(b.columnName)
    );

    return saveCompletedDetectionRun({
      schemaScanId: schemaContext.schemaScanId,
      sampleLimit,
      startedAt,
      completedAt: new Date().toISOString(),
      totalTables: targetTableCount,
      totalColumns: targetColumns.length,
      analyzedColumns,
      results: candidateResults,
      detectionErrors,
    });
  } catch (err) {
    saveFailedDetectionRun({
      schemaScanId: schemaContext.schemaScanId,
      connectionId: schemaContext.connectionId,
      schemaName: schemaContext.schemaName,
      sampleLimit,
      startedAt,
      completedAt: new Date().toISOString(),
      totalTables: targetTableCount,
      totalColumns: targetColumns.length,
      detectionErrors: [
        ...detectionErrors,
        {
          tableName: '*',
          columnName: '*',
          errorCode: 'RUN_FAILED',
          message: 'Detection run aborted due to database or processing failure.',
        },
      ],
    });
    throw err;
  } finally {
    isDetectionInProgress = false;
  }
}

export function getLatestPiiDetection(connectionId?: string): {
  run: PiiDetectionRunSummary;
  summary: PiiDetectionAggregateStats;
  results: PiiDetectionResultRecord[];
} {
  const latest = findLatestCompletedDetectionRun(connectionId);
  if (!latest) {
    throw new ResourceNotFoundError(
      `No completed PII detection run found${connectionId ? ` for connection "${connectionId}"` : ''}. Run POST /api/pii-detection/scan first.`
    );
  }
  const summary = buildDetectionAggregateStats(latest);
  const results = findDetectionResults({ runId: latest.runId, connectionId: latest.connectionId });
  return { run: latest, summary, results };
}

export function listPiiDetectionRuns(connectionId?: string): PiiDetectionRunSummary[] {
  return findAllDetectionRuns(connectionId);
}

export function getPiiDetectionRunDetail(runId: number): {
  run: PiiDetectionRunSummary;
  results: PiiDetectionResultRecord[];
} {
  if (!Number.isInteger(runId) || runId <= 0) {
    throw new InvalidInputError('Invalid runId parameter. Expected a positive integer.');
  }
  const run = findDetectionRunById(runId);
  if (!run) {
    throw new ResourceNotFoundError(`PII detection run ${runId} was not found.`);
  }
  const results = findDetectionResults({ runId });
  return { run, results };
}

export function listFilteredPiiDetectionResults(filter: PiiDetectionFilter): {
  runId: number;
  connectionId: string;
  results: PiiDetectionResultRecord[];
} {
  let targetRunId = filter.runId;
  let resolvedConnectionId = filter.connectionId;

  if (targetRunId !== undefined) {
    const targetRun = findDetectionRunById(targetRunId);
    if (!targetRun) {
      throw new ResourceNotFoundError(`PII detection run ${targetRunId} was not found.`);
    }
    if (
      resolvedConnectionId &&
      targetRun.connectionId.toLowerCase() !== resolvedConnectionId.toLowerCase()
    ) {
      throw new ScanConflictError(
        `PII detection run ${targetRunId} belongs to "${targetRun.connectionId}", not "${resolvedConnectionId}".`
      );
    }
    resolvedConnectionId = targetRun.connectionId;
  } else {
    const latest = findLatestCompletedDetectionRun(resolvedConnectionId);
    if (!latest) {
      throw new ResourceNotFoundError(
        `No completed PII detection run found${resolvedConnectionId ? ` for connection "${resolvedConnectionId}"` : ''}. Run POST /api/pii-detection/scan first.`
      );
    }
    targetRunId = latest.runId;
    resolvedConnectionId = latest.connectionId;
  }

  const results = findDetectionResults({
    ...filter,
    connectionId: resolvedConnectionId,
    runId: targetRunId,
  });

  return { runId: targetRunId, connectionId: resolvedConnectionId ?? 'saffron_bank', results };
}

export function getLatestPiiDetectionSummary(connectionId?: string): PiiDetectionAggregateStats {
  const latest = findLatestCompletedDetectionRun(connectionId);
  if (!latest) {
    throw new ResourceNotFoundError(
      `No completed PII detection run found${connectionId ? ` for connection "${connectionId}"` : ''}. Run POST /api/pii-detection/scan first.`
    );
  }
  return buildDetectionAggregateStats(latest);
}
