import { Request, Response } from 'express';
import {
  InvalidInputError,
  ResourceNotFoundError,
} from '../../services/schema-scanner.service';
import { UnauthorizedError } from '../auth/auth.service';
import {
  extractRequestAuditContext,
  getAuditEventById,
  listAuditEvents,
  verifyAuditChainWithAuditTrail,
} from './audit.service';

function handleAuditError(err: unknown, res: Response): void {
  if (err instanceof InvalidInputError) {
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

  const safeMsg = err instanceof Error ? err.message : 'Unexpected audit error';
  console.error(`[MaskLens] Audit controller error: ${safeMsg}`);
  res.status(500).json({ success: false, message: 'Audit operation failed.' });
}

export function listAuditEventsHandler(req: Request, res: Response): void {
  try {
    const actorUserId =
      req.query.actorUserId !== undefined && String(req.query.actorUserId).trim() !== ''
        ? Number(req.query.actorUserId)
        : undefined;
    const page =
      req.query.page !== undefined && String(req.query.page).trim() !== ''
        ? Number(req.query.page)
        : undefined;
    const limit =
      req.query.limit !== undefined && String(req.query.limit).trim() !== ''
        ? Number(req.query.limit)
        : undefined;

    const result = listAuditEvents({
      eventType:
        typeof req.query.eventType === 'string' && req.query.eventType.trim() !== ''
          ? req.query.eventType
          : undefined,
      action:
        typeof req.query.action === 'string' && req.query.action.trim() !== ''
          ? req.query.action
          : undefined,
      actorUserId,
      outcome:
        typeof req.query.outcome === 'string' && req.query.outcome.trim() !== ''
          ? req.query.outcome
          : undefined,
      from:
        typeof req.query.from === 'string' && req.query.from.trim() !== ''
          ? req.query.from
          : undefined,
      to:
        typeof req.query.to === 'string' && req.query.to.trim() !== ''
          ? req.query.to
          : undefined,
      page,
      limit,
    });

    res.status(200).json({
      success: true,
      page: result.page,
      limit: result.limit,
      total: result.total,
      count: result.events.length,
      data: result.events,
    });
  } catch (err) {
    handleAuditError(err, res);
  }
}

export function getAuditEventByIdHandler(req: Request, res: Response): void {
  try {
    const id = Number(req.params.id);
    const event = getAuditEventById(id);
    res.status(200).json({
      success: true,
      data: event,
    });
  } catch (err) {
    handleAuditError(err, res);
  }
}

export function verifyAuditChainHandler(req: Request, res: Response): void {
  try {
    if (!req.authUser) {
      throw new UnauthorizedError('Authentication required.');
    }
    const ctx = extractRequestAuditContext(req);
    const verification = verifyAuditChainWithAuditTrail({
      actorUserId: req.authUser.userId,
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
    });

    res.status(200).json({
      success: true,
      data: verification,
    });
  } catch (err) {
    handleAuditError(err, res);
  }
}
