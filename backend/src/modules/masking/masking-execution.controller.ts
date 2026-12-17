import { Request, Response } from 'express';
import {
  InvalidInputError,
  ResourceNotFoundError,
} from '../../services/schema-scanner.service';
import { UnauthorizedError } from '../auth/auth.service';
import { executeControlledFixtureMasking } from './masking-execution.service';
import { MaskingExecutionError } from './masking-execution.types';

const FORBIDDEN_CLIENT_FIELDS = [
  'rows',
  'rawRows',
  'data',
  'decisions',
  'policies',
  'policyDecisions',
  'roles',
  'roleId',
  'permissions',
  'userId',
  'classificationId',
  'classifications',
  'strategyId',
  'maskingStrategy',
  'sql',
  'query',
  'actor',
] as const;

function handleMaskingError(err: unknown, res: Response): void {
  if (err instanceof InvalidInputError || err instanceof MaskingExecutionError) {
    res.status(400).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof UnauthorizedError) {
    res.status(401).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ResourceNotFoundError) {
    res.status(404).json({ success: false, message: err.message });
    return;
  }

  const safeMsg = err instanceof Error ? err.message : 'Unexpected masking execution error';
  console.error(`[MaskLens] Masking controller error: ${safeMsg}`);
  res.status(500).json({ success: false, message: 'Masking execution failed.' });
}

export function executeMaskingHandler(req: Request, res: Response): void {
  try {
    if (!req.authUser) {
      throw new UnauthorizedError('Authentication required.');
    }

    const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? req.body
      : null) as Record<string, unknown> | null;

    if (!body) {
      throw new InvalidInputError('Request body must be a JSON object.');
    }

    for (const forbidden of FORBIDDEN_CLIENT_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(body, forbidden)) {
        throw new InvalidInputError(
          `Forbidden security parameter "${forbidden}": client-supplied rows, SQL, decisions, roles, or classifications are not permitted.`
        );
      }
    }

    if (typeof body.tableName !== 'string' || !body.tableName.trim()) {
      throw new InvalidInputError('tableName is required.');
    }

    let fields: string[] | undefined;
    if (body.fields !== undefined) {
      if (
        !Array.isArray(body.fields) ||
        !body.fields.every((item): item is string => typeof item === 'string')
      ) {
        throw new InvalidInputError('fields must be an array of column name strings.');
      }
      fields = body.fields;
    }

    let rowCount: number | undefined;
    if (body.rowCount !== undefined) {
      if (typeof body.rowCount !== 'number' || !Number.isInteger(body.rowCount)) {
        throw new InvalidInputError('rowCount must be an integer.');
      }
      rowCount = body.rowCount;
    }

    const result = executeControlledFixtureMasking({
      authenticatedUserId: req.authUser.userId,
      sourceId: typeof body.sourceId === 'string' ? body.sourceId : undefined,
      schemaName: typeof body.schemaName === 'string' ? body.schemaName : undefined,
      tableName: body.tableName,
      fields,
      rowCount,
    });

    res.status(200).json({
      success: true,
      fixtureMode: result.fixtureMode,
      summary: result.summary,
      rows: result.rows,
      explainMyMask: result.explainMyMask,
    });
  } catch (err) {
    handleMaskingError(err, res);
  }
}
