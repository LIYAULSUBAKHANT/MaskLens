import { Request, Response } from 'express';
import {
  checkAdapterHealth,
  checkAllAdaptersHealth,
  getAdapterCapabilities,
  listConfiguredAdapters,
} from './database-adapter.service';
import { DatabaseAdapterError } from './database-adapter.types';

function handleAdapterHttpError(err: unknown, res: Response): void {
  if (err instanceof DatabaseAdapterError) {
    res.status(err.statusCode).json({
      success: false,
      code: err.code,
      message: err.message,
    });
    return;
  }
  const safeMsg = err instanceof Error ? err.message : 'Unexpected adapter error';
  console.error(`[MaskLens] Database adapter controller error: ${safeMsg}`);
  res.status(500).json({
    success: false,
    code: 'ADAPTER_INTERNAL_ERROR',
    message: 'Database adapter operation failed.',
  });
}

export function listAdaptersHandler(_req: Request, res: Response): void {
  try {
    const adapters = listConfiguredAdapters();
    res.status(200).json({
      success: true,
      count: adapters.length,
      data: adapters,
    });
  } catch (err) {
    handleAdapterHttpError(err, res);
  }
}

export async function getAllAdaptersHealthHandler(_req: Request, res: Response): Promise<void> {
  try {
    const health = await checkAllAdaptersHealth();
    res.status(200).json({
      success: true,
      data: health,
    });
  } catch (err) {
    handleAdapterHttpError(err, res);
  }
}

export async function getAdapterHealthByIdHandler(req: Request, res: Response): Promise<void> {
  try {
    const connectionId = Array.isArray(req.params.connectionId)
      ? req.params.connectionId[0]
      : req.params.connectionId;
    const health = await checkAdapterHealth(connectionId);
    res.status(health.connected ? 200 : 503).json({
      success: health.connected,
      data: health,
    });
  } catch (err) {
    handleAdapterHttpError(err, res);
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
    handleAdapterHttpError(err, res);
  }
}
