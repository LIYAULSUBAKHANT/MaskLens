import { Request, Response } from 'express';
import {
  getDiscoveredIndexes,
  getDiscoveredRelationships,
  getDiscoveredTableColumns,
  getDiscoveredTables,
  getLatestSchemaScan,
  InvalidInputError,
  ResourceNotFoundError,
  runSchemaScan,
  runSchemaScanForConnection,
  ScanConflictError,
} from '../services/schema-scanner.service';

interface ErrorResponse {
  success: false;
  message: string;
}

function getOptionalConnectionId(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return undefined;
}

function handleControllerError(err: unknown, res: Response<ErrorResponse>): void {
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

  const safeMessage =
    err instanceof Error ? err.message : 'An unexpected error occurred while processing schema metadata.';
  console.error(`[MaskLens] Schema endpoint error: ${safeMessage}`);

  res.status(500).json({
    success: false,
    message: 'Failed to process schema discovery request.',
  });
}

export async function triggerSchemaScan(req: Request, res: Response): Promise<void> {
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const connectionId =
      getOptionalConnectionId(body.connectionId) ?? getOptionalConnectionId(req.query.connectionId);
    const scan = connectionId
      ? await runSchemaScanForConnection(connectionId)
      : runSchemaScan();
    res.status(200).json({
      success: true,
      message: 'Schema scan completed successfully',
      scan,
    });
  } catch (err) {
    handleControllerError(err, res);
  }
}

export function getLatestScanSummary(req: Request, res: Response): void {
  try {
    const connectionId = getOptionalConnectionId(req.query.connectionId);
    const scan = getLatestSchemaScan(connectionId);
    res.status(200).json({
      success: true,
      scan,
    });
  } catch (err) {
    handleControllerError(err, res);
  }
}

export function listDiscoveredTables(req: Request, res: Response): void {
  try {
    const connectionId = getOptionalConnectionId(req.query.connectionId);
    const result = getDiscoveredTables(connectionId);
    res.status(200).json({
      success: true,
      scanId: result.scanId,
      count: result.tables.length,
      tables: result.tables,
    });
  } catch (err) {
    handleControllerError(err, res);
  }
}

export function listTableColumns(req: Request, res: Response): void {
  try {
    const rawParam = req.params.tableName;
    const tableName = Array.isArray(rawParam) ? rawParam[0] ?? '' : rawParam ?? '';
    const connectionId = getOptionalConnectionId(req.query.connectionId);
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
    handleControllerError(err, res);
  }
}

export function listRelationships(req: Request, res: Response): void {
  try {
    const connectionId = getOptionalConnectionId(req.query.connectionId);
    const result = getDiscoveredRelationships(connectionId);
    res.status(200).json({
      success: true,
      scanId: result.scanId,
      count: result.relationships.length,
      relationships: result.relationships,
    });
  } catch (err) {
    handleControllerError(err, res);
  }
}

export function listIndexes(req: Request, res: Response): void {
  try {
    const connectionId = getOptionalConnectionId(req.query.connectionId);
    const result = getDiscoveredIndexes(connectionId);
    res.status(200).json({
      success: true,
      scanId: result.scanId,
      count: result.indexes.length,
      indexes: result.indexes,
    });
  } catch (err) {
    handleControllerError(err, res);
  }
}
