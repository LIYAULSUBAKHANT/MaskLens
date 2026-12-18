import { Request, Response } from 'express';
import { sendHttpError } from '../../middleware/error.middleware';
import { resolveOptionalAllowlistedConnectionId } from '../database-adapters/database-adapter.registry';
import { InvalidInputError } from '../../services/schema-scanner.service';
import {
  getLatestPiiDetection,
  getLatestPiiDetectionSummary,
  getPiiDetectionRunDetail,
  listFilteredPiiDetectionResults,
  listPiiDetectionRuns,
  startPiiDetectionScan,
  startPiiDetectionScanForConnection,
} from './pii-detection.service';
import {
  CandidatePiiType,
  ConfidenceLevel,
  PiiDetectionFilter,
  ReviewStatus,
} from './pii-detection.types';
import { MAX_SAMPLE_LIMIT, MIN_SAMPLE_LIMIT } from './pii-sampling.service';

const VALID_PII_TYPES = new Set<CandidatePiiType>([
  'PERSON_NAME',
  'EMAIL',
  'PHONE',
  'DATE_OF_BIRTH',
  'ADDRESS',
  'AADHAAR',
  'PAN',
  'CARD_NUMBER',
  'BANK_ACCOUNT_NUMBER',
  'IFSC',
  'CUSTOMER_IDENTIFIER',
  'ACCOUNT_IDENTIFIER',
]);

const VALID_CONFIDENCE_LEVELS = new Set<ConfidenceLevel>(['HIGH', 'MEDIUM', 'LOW']);
const VALID_REVIEW_STATUSES = new Set<ReviewStatus>(['PENDING_REVIEW', 'CONFIRMED', 'DISMISSED']);

const PII_ERROR_OPTIONS = {
  contextLabel: 'PII detection endpoint',
  fallbackMessage: 'Failed to process PII detection request.',
} as const;

function getQueryString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

export async function triggerPiiDetectionScan(req: Request, res: Response): Promise<void> {
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const bodyConn = resolveOptionalAllowlistedConnectionId(body.connectionId);
    const queryConn = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    if (bodyConn && queryConn && bodyConn.toLowerCase() !== queryConn.toLowerCase()) {
      throw new InvalidInputError('Conflicting connectionId values in request body and query.');
    }
    const connectionId = bodyConn ?? queryConn;

    let sampleLimit: number | undefined;
    if (body.sampleLimit !== undefined) {
      if (
        typeof body.sampleLimit !== 'number' ||
        !Number.isInteger(body.sampleLimit) ||
        body.sampleLimit < MIN_SAMPLE_LIMIT ||
        body.sampleLimit > MAX_SAMPLE_LIMIT
      ) {
        throw new InvalidInputError(
          `sampleLimit must be an integer between ${MIN_SAMPLE_LIMIT} and ${MAX_SAMPLE_LIMIT}.`
        );
      }
      sampleLimit = body.sampleLimit;
    }

    let schemaScanId: number | undefined;
    if (body.schemaScanId !== undefined) {
      if (
        typeof body.schemaScanId !== 'number' ||
        !Number.isInteger(body.schemaScanId) ||
        body.schemaScanId <= 0
      ) {
        throw new InvalidInputError('schemaScanId must be a positive integer.');
      }
      schemaScanId = body.schemaScanId;
    }

    let tables: string[] | undefined;
    if (body.tables !== undefined) {
      if (
        !Array.isArray(body.tables) ||
        body.tables.some((t) => typeof t !== 'string' || !t.trim())
      ) {
        throw new InvalidInputError('tables must be an array of non-empty table names.');
      }
      tables = body.tables as string[];
    }

    const run =
      connectionId || schemaScanId !== undefined
        ? await startPiiDetectionScanForConnection({
            connectionId,
            sampleLimit,
            schemaScanId,
            tables,
          })
        : startPiiDetectionScan({ sampleLimit, schemaScanId, tables });

    res.status(200).json({
      success: true,
      message: 'PII detection completed',
      data: run,
    });
  } catch (err) {
    sendHttpError(res, err, PII_ERROR_OPTIONS);
  }
}

export function getLatestPiiDetectionHandler(req: Request, res: Response): void {
  try {
    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    const latest = getLatestPiiDetection(connectionId);
    res.status(200).json({
      success: true,
      data: latest,
    });
  } catch (err) {
    sendHttpError(res, err, PII_ERROR_OPTIONS);
  }
}

export function listPiiDetectionRunsHandler(req: Request, res: Response): void {
  try {
    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    const runs = listPiiDetectionRuns(connectionId);
    res.status(200).json({
      success: true,
      count: runs.length,
      data: runs,
    });
  } catch (err) {
    sendHttpError(res, err, PII_ERROR_OPTIONS);
  }
}

export function getPiiDetectionRunByIdHandler(req: Request, res: Response): void {
  try {
    const rawRunId = Array.isArray(req.params.runId) ? req.params.runId[0] : req.params.runId;
    if (!rawRunId || !/^\d+$/.test(rawRunId)) {
      throw new InvalidInputError('Invalid runId parameter. Expected a positive integer.');
    }

    const runId = Number(rawRunId);
    const detail = getPiiDetectionRunDetail(runId);

    res.status(200).json({
      success: true,
      data: detail,
    });
  } catch (err) {
    sendHttpError(res, err, PII_ERROR_OPTIONS);
  }
}

export function listPiiDetectionResultsHandler(req: Request, res: Response): void {
  try {
    const filter: PiiDetectionFilter = {};

    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    if (connectionId) {
      filter.connectionId = connectionId;
    }

    const tableName = getQueryString(req.query.tableName);
    if (tableName) {
      if (!/^[A-Za-z0-9_.-]+$/.test(tableName)) {
        throw new InvalidInputError('Invalid tableName filter.');
      }
      filter.tableName = tableName;
    }

    const candidatePiiType = getQueryString(req.query.candidatePiiType);
    if (candidatePiiType) {
      if (!VALID_PII_TYPES.has(candidatePiiType as CandidatePiiType)) {
        throw new InvalidInputError('Invalid candidatePiiType filter.');
      }
      filter.candidatePiiType = candidatePiiType as CandidatePiiType;
    }

    const confidenceLevel = getQueryString(req.query.confidenceLevel);
    if (confidenceLevel) {
      if (!VALID_CONFIDENCE_LEVELS.has(confidenceLevel as ConfidenceLevel)) {
        throw new InvalidInputError(
          'Invalid confidenceLevel filter. Expected HIGH, MEDIUM, or LOW.'
        );
      }
      filter.confidenceLevel = confidenceLevel as ConfidenceLevel;
    }

    const reviewStatus = getQueryString(req.query.reviewStatus);
    if (reviewStatus) {
      if (!VALID_REVIEW_STATUSES.has(reviewStatus as ReviewStatus)) {
        throw new InvalidInputError(
          'Invalid reviewStatus filter. Expected PENDING_REVIEW, CONFIRMED, or DISMISSED.'
        );
      }
      filter.reviewStatus = reviewStatus as ReviewStatus;
    }

    const rawRunId = getQueryString(req.query.runId);
    if (rawRunId) {
      if (!/^\d+$/.test(rawRunId)) {
        throw new InvalidInputError('Invalid runId filter.');
      }
      filter.runId = Number(rawRunId);
    }

    const { runId, connectionId: resolvedConn, results } = listFilteredPiiDetectionResults(filter);

    res.status(200).json({
      success: true,
      runId,
      connectionId: resolvedConn,
      count: results.length,
      data: results,
    });
  } catch (err) {
    sendHttpError(res, err, PII_ERROR_OPTIONS);
  }
}

export function getPiiDetectionSummaryHandler(req: Request, res: Response): void {
  try {
    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    const summary = getLatestPiiDetectionSummary(connectionId);
    res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (err) {
    sendHttpError(res, err, PII_ERROR_OPTIONS);
  }
}
