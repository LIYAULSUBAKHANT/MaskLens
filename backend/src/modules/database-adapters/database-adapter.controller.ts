import { Request, Response } from 'express';
import { extractRequestAuditContext, recordBestEffortAuditEvent } from '../audit/audit.service';
import { sendHttpError } from '../../middleware/error.middleware';
import {
  checkAdapterHealth,
  checkAllAdaptersHealth,
  getAdapterCapabilities,
  listConfiguredAdapters,
} from './database-adapter.service';

const ADAPTER_ERROR_OPTIONS = {
  contextLabel: 'Database adapter controller',
  fallbackCode: 'ADAPTER_INTERNAL_ERROR',
  fallbackMessage: 'Database adapter operation failed.',
} as const;

export function listAdaptersHandler(_req: Request, res: Response): void {
  try {
    const adapters = listConfiguredAdapters();
    res.status(200).json({
      success: true,
      count: adapters.length,
      data: adapters,
    });
  } catch (err) {
    sendHttpError(res, err, ADAPTER_ERROR_OPTIONS);
  }
}

export async function getAllAdaptersHealthHandler(req: Request, res: Response): Promise<void> {
  const ctx = extractRequestAuditContext(req);
  try {
    const health = await checkAllAdaptersHealth();
    const allConnected = health.every((item) => item.connected);
    recordBestEffortAuditEvent({
      actorUserId: req.authUser?.userId ?? null,
      eventType: 'AUDIT',
      action: 'DATASOURCE_HEALTH_CHECKED',
      resourceType: 'DATASOURCE',
      resourceId: 'ALL',
      outcome: allConnected ? 'SUCCESS' : 'FAILURE',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
      metadata: {
        checkedCount: health.length,
        connections: health.map((item) => ({
          connectionId: item.connectionId,
          type: item.type,
          connected: item.connected,
          privilegesVerifiedReadOnly: item.privilegesVerifiedReadOnly,
        })),
      },
    });
    res.status(200).json({
      success: true,
      data: health,
    });
  } catch (err) {
    sendHttpError(res, err, ADAPTER_ERROR_OPTIONS);
  }
}

export async function getAdapterHealthByIdHandler(req: Request, res: Response): Promise<void> {
  const ctx = extractRequestAuditContext(req);
  try {
    const connectionId = Array.isArray(req.params.connectionId)
      ? req.params.connectionId[0]
      : req.params.connectionId;
    const health = await checkAdapterHealth(connectionId);
    recordBestEffortAuditEvent({
      actorUserId: req.authUser?.userId ?? null,
      eventType: 'AUDIT',
      action: 'DATASOURCE_HEALTH_CHECKED',
      resourceType: 'DATASOURCE',
      resourceId: health.connectionId,
      outcome: health.connected ? 'SUCCESS' : 'FAILURE',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
      metadata: {
        type: health.type,
        connected: health.connected,
        privilegesVerifiedReadOnly: health.privilegesVerifiedReadOnly,
      },
    });
    res.status(health.connected ? 200 : 503).json({
      success: health.connected,
      data: health,
    });
  } catch (err) {
    sendHttpError(res, err, ADAPTER_ERROR_OPTIONS);
  }
}

export function getAdapterCapabilitiesHandler(req: Request, res: Response): void {
  try {
    const connectionId = Array.isArray(req.params.connectionId)
      ? req.params.connectionId[0]
      : req.params.connectionId;
    const capabilities = getAdapterCapabilities(connectionId);
    res.status(200).json({
      success: true,
      data: capabilities,
    });
  } catch (err) {
    sendHttpError(res, err, ADAPTER_ERROR_OPTIONS);
  }
}
