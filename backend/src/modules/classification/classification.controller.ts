import { Request, Response } from 'express';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import { ForbiddenError, UnauthorizedError } from '../auth/auth.service';
import { CandidatePiiType, ConfidenceLevel } from '../pii-detection/pii-detection.types';
import {
  getClassificationDetail,
  getClassificationHistory,
  getLatestClassificationRunSummary,
  listClassificationResults,
  listPendingReviewColumns,
  listQuarantinedColumns,
  reviewColumnClassification,
  runClassification,
} from './classification.service';
import {
  ClassificationCategory,
  ClassificationFilter,
  ClassificationReviewStatus,
  ReviewAction,
} from './classification.types';

const VALID_CLASSIFICATIONS = new Set<ClassificationCategory>([
  'PII_HIGH',
  'FINANCIAL_CONFIDENTIAL',
  'PUBLIC',
  'QUARANTINED',
]);

const VALID_REVIEW_STATUSES = new Set<ClassificationReviewStatus>([
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED',
  'CHANGED',
]);

const VALID_CONFIDENCE_LEVELS = new Set<ConfidenceLevel>(['HIGH', 'MEDIUM', 'LOW']);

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

const VALID_REVIEW_ACTIONS = new Set<ReviewAction>(['APPROVE', 'REJECT', 'CHANGE']);

function handleError(err: unknown, res: Response): void {
  if (err instanceof UnauthorizedError) {
    res.status(401).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ForbiddenError) {
    res.status(403).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof InvalidInputError) {
    res.status(400).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ResourceNotFoundError) {
    res.status(404).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ScanConflictError) {
    res.status(409).json({ success: false, message: err.message });
    return;
  }

  const safeMsg = err instanceof Error ? err.message : 'Unexpected classification error';
  console.error(`[MaskLens] Classification endpoint error: ${safeMsg}`);

  res.status(500).json({
    success: false,
    message: 'Failed to process classification request.',
  });
}

function getQueryString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function parseIdParam(rawParam: string | string[] | undefined): number {
  const val = Array.isArray(rawParam) ? rawParam[0] : rawParam;
  if (!val || !/^\d+$/.test(val)) {
    throw new InvalidInputError('Invalid classification id parameter. Expected a positive integer.');
  }
  return Number(val);
}

export function triggerClassificationRun(req: Request, res: Response): void {
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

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

    let detectionRunId: number | undefined;
    if (body.detectionRunId !== undefined) {
      if (
        typeof body.detectionRunId !== 'number' ||
        !Number.isInteger(body.detectionRunId) ||
        body.detectionRunId <= 0
      ) {
        throw new InvalidInputError('detectionRunId must be a positive integer.');
      }
      detectionRunId = body.detectionRunId;
    }

    const connectionId = getQueryString(body.connectionId) ?? getQueryString(req.query.connectionId);
    const summary = runClassification({ connectionId, schemaScanId, detectionRunId });
    res.status(200).json({
      success: true,
      message: 'Classification run completed',
      data: summary,
    });
  } catch (err) {
    handleError(err, res);
  }
}

export function getLatestClassificationHandler(req: Request, res: Response): void {
  try {
    const connectionId = getQueryString(req.query.connectionId);
    const summary = getLatestClassificationRunSummary(connectionId);
    res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (err) {
    handleError(err, res);
  }
}

export function listClassificationResultsHandler(req: Request, res: Response): void {
  try {
    const filter: ClassificationFilter = {};

    const connectionId = getQueryString(req.query.connectionId);
    if (connectionId) {
      filter.connectionId = connectionId;
    }

    const schemaName = getQueryString(req.query.schemaName);
    if (schemaName) {
      filter.schemaName = schemaName;
    }

    const classification = getQueryString(req.query.classification);
    if (classification) {
      if (!VALID_CLASSIFICATIONS.has(classification as ClassificationCategory)) {
        throw new InvalidInputError(
          'Invalid classification filter. Expected PII_HIGH, FINANCIAL_CONFIDENTIAL, PUBLIC, or QUARANTINED.'
        );
      }
      filter.classification = classification as ClassificationCategory;
    }

    const piiType = getQueryString(req.query.piiType);
    if (piiType) {
      if (!VALID_PII_TYPES.has(piiType as CandidatePiiType)) {
        throw new InvalidInputError('Invalid piiType filter.');
      }
      filter.piiType = piiType as CandidatePiiType;
    }

    const confidenceLevel = getQueryString(req.query.confidenceLevel);
    if (confidenceLevel) {
      if (!VALID_CONFIDENCE_LEVELS.has(confidenceLevel as ConfidenceLevel)) {
        throw new InvalidInputError('Invalid confidenceLevel filter. Expected HIGH, MEDIUM, or LOW.');
      }
      filter.confidenceLevel = confidenceLevel as ConfidenceLevel;
    }

    const reviewStatus = getQueryString(req.query.reviewStatus);
    if (reviewStatus) {
      if (!VALID_REVIEW_STATUSES.has(reviewStatus as ClassificationReviewStatus)) {
        throw new InvalidInputError(
          'Invalid reviewStatus filter. Expected PENDING_REVIEW, APPROVED, REJECTED, or CHANGED.'
        );
      }
      filter.reviewStatus = reviewStatus as ClassificationReviewStatus;
    }

    const tableName = getQueryString(req.query.tableName);
    if (tableName) {
      if (!/^[A-Za-z0-9_.-]+$/.test(tableName)) {
        throw new InvalidInputError('Invalid tableName filter.');
      }
      filter.tableName = tableName;
    }

    const results = listClassificationResults(filter);
    res.status(200).json({
      success: true,
      count: results.length,
      data: results,
    });
  } catch (err) {
    handleError(err, res);
  }
}

export function listQuarantinedHandler(req: Request, res: Response): void {
  try {
    const connectionId = getQueryString(req.query.connectionId);
    const items = listQuarantinedColumns(connectionId);
    res.status(200).json({
      success: true,
      count: items.length,
      data: items,
    });
  } catch (err) {
    handleError(err, res);
  }
}

export function listPendingReviewHandler(req: Request, res: Response): void {
  try {
    const connectionId = getQueryString(req.query.connectionId);
    const items = listPendingReviewColumns(connectionId);
    res.status(200).json({
      success: true,
      count: items.length,
      data: items,
    });
  } catch (err) {
    handleError(err, res);
  }
}

export function getClassificationDetailHandler(req: Request, res: Response): void {
  try {
    const id = parseIdParam(req.params.id);
    const detail = getClassificationDetail(id);
    res.status(200).json({
      success: true,
      data: detail,
    });
  } catch (err) {
    handleError(err, res);
  }
}

export function reviewClassificationHandler(req: Request, res: Response): void {
  try {
    const id = parseIdParam(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.action !== 'string' || !VALID_REVIEW_ACTIONS.has(body.action as ReviewAction)) {
      throw new InvalidInputError('Invalid review action. Expected APPROVE, REJECT, or CHANGE.');
    }
    const action = body.action as ReviewAction;

    let classification: ClassificationCategory | undefined;
    if (body.classification !== undefined) {
      if (
        typeof body.classification !== 'string' ||
        !VALID_CLASSIFICATIONS.has(body.classification as ClassificationCategory)
      ) {
        throw new InvalidInputError(
          'Invalid classification value. Expected PII_HIGH, FINANCIAL_CONFIDENTIAL, PUBLIC, or QUARANTINED.'
        );
      }
      classification = body.classification as ClassificationCategory;
    }

    if (typeof body.reason !== 'string' || body.reason.trim().length < 3) {
      throw new InvalidInputError('A mandatory review reason (minimum 3 characters) is required.');
    }

    if (!req.authUser) {
      throw new UnauthorizedError('Authentication required.');
    }

    const updated = reviewColumnClassification(id, {
      action,
      classification,
      reason: body.reason,
      principal: req.authUser,
    });

    res.status(200).json({
      success: true,
      message: `Classification ${action.toLowerCase()} action recorded`,
      data: updated,
    });
  } catch (err) {
    handleError(err, res);
  }
}

export function getClassificationHistoryHandler(req: Request, res: Response): void {
  try {
    const id = parseIdParam(req.params.id);
    const history = getClassificationHistory(id);
    res.status(200).json({
      success: true,
      count: history.length,
      data: history,
    });
  } catch (err) {
    handleError(err, res);
  }
}
