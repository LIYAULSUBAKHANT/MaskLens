import { Request, Response } from 'express';
import {
  extractRequestAuditContext,
  recordBestEffortAuditEvent,
} from '../modules/audit/audit.service';
import { resolveOptionalAllowlistedConnectionId } from '../modules/database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../modules/database-adapters/database-adapter.types';
import { sendHttpError } from '../middleware/error.middleware';
import {
  getDiscoveredIndexes,
  getDiscoveredRelationships,
  getDiscoveredTableColumns,
  getDiscoveredTables,
  getLatestSchemaScan,
  InvalidInputError,
  runSchemaScan,
  runSchemaScanForConnection,
} from '../services/schema-scanner.service';

const SCHEMA_ERROR_OPTIONS = {
  contextLabel: 'Schema endpoint',
  fallbackMessage: 'Failed to process schema discovery request.',
} as const;

export async function triggerSchemaScan(req: Request, res: Response): Promise<void> {
  const ctx = extractRequestAuditContext(req);
  let targetConn: string | undefined;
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
    targetConn = bodyConn ?? queryConn;
    const scan = targetConn ? await runSchemaScanForConnection(targetConn) : runSchemaScan();
    recordBestEffortAuditEvent({
      actorUserId: req.authUser?.userId ?? null,
      eventType: 'AUDIT',
      action: 'SCHEMA_SCAN_COMPLETED',
      resourceType: 'SCHEMA_SCAN',
      resourceId: scan.connectionId ?? targetConn ?? 'saffron_bank',
      outcome: 'SUCCESS',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
      metadata: {
        scanId: scan.id,
        databaseType: scan.databaseType ?? 'sqlite',
        schemaName: scan.schemaName ?? 'main',
        tables: scan.tables,
        columns: scan.columns,
        foreignKeys: scan.foreignKeys,
        indexes: scan.indexes,
      },
    });
    res.status(200).json({
      success: true,
      message: 'Schema scan completed successfully',
      scan,
    });
  } catch (err) {
    recordBestEffortAuditEvent({
      actorUserId: req.authUser?.userId ?? null,
      eventType: 'AUDIT',
      action: 'SCHEMA_SCAN_FAILED',
      resourceType: 'SCHEMA_SCAN',
      resourceId: targetConn ?? 'saffron_bank',
      outcome: 'FAILURE',
      reasonCode: err instanceof DatabaseAdapterError ? err.code : 'SCHEMA_SCAN_ERROR',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
    });
    sendHttpError(res, err, SCHEMA_ERROR_OPTIONS);
  }
}

export function getLatestScanSummary(req: Request, res: Response): void {
  try {
    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    const scan = getLatestSchemaScan(connectionId);
    res.status(200).json({
      success: true,
      scan,
    });
  } catch (err) {
    sendHttpError(res, err, SCHEMA_ERROR_OPTIONS);
  }
}

export function listDiscoveredTables(req: Request, res: Response): void {
  try {
    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    const result = getDiscoveredTables(connectionId);
    res.status(200).json({
      success: true,
      scanId: result.scanId,
      count: result.tables.length,
      tables: result.tables,
    });
  } catch (err) {
    sendHttpError(res, err, SCHEMA_ERROR_OPTIONS);
  }
}

export function listTableColumns(req: Request, res: Response): void {
  try {
    const rawParam = req.params.tableName;
    const tableName = Array.isArray(rawParam) ? (rawParam[0] ?? '') : (rawParam ?? '');
    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    const result = getDiscoveredTableColumns(tableName, connectionId);
    res.status(200).json({
      success: true,
      scanId: result.scanId,
      tableName: result.tableName,
      objectType: result.objectType,
      count: result.columns.length,
      columns: result.columns,
    });
  } catch (err) {
    sendHttpError(res, err, SCHEMA_ERROR_OPTIONS);
  }
}

export function listRelationships(req: Request, res: Response): void {
  try {
    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    const result = getDiscoveredRelationships(connectionId);
    res.status(200).json({
      success: true,
      scanId: result.scanId,
      count: result.relationships.length,
      relationships: result.relationships,
    });
  } catch (err) {
    sendHttpError(res, err, SCHEMA_ERROR_OPTIONS);
  }
}

export function listIndexes(req: Request, res: Response): void {
  try {
    const connectionId = resolveOptionalAllowlistedConnectionId(req.query.connectionId);
    const result = getDiscoveredIndexes(connectionId);
    res.status(200).json({
      success: true,
      scanId: result.scanId,
      count: result.indexes.length,
      indexes: result.indexes,
    });
  } catch (err) {
    sendHttpError(res, err, SCHEMA_ERROR_OPTIONS);
  }
}
