import { Request, Response } from 'express';
import { z } from 'zod';
import { sendHttpError } from '../../middleware/error.middleware';
import { InvalidInputError } from '../../utils/domain-errors';
import { extractRequestAuditContext, recordBestEffortAuditEvent } from '../audit/audit.service';
import { checkNerServiceHealth, NER_MAX_TEXT_LENGTH, redactTextWithNerService } from './ner.client';

const RedactInputSchema = z
  .object({
    text: z.string().min(1, 'text must not be empty.').max(NER_MAX_TEXT_LENGTH),
  })
  .strict();

const NER_ERROR_OPTIONS = {
  contextLabel: 'NER gateway',
  fallbackMessage: 'NER redaction operation failed safely.',
  fallbackCode: 'NER_GATEWAY_ERROR',
} as const;

export async function getNerHealthHandler(_req: Request, res: Response): Promise<void> {
  try {
    const health = await checkNerServiceHealth();
    res.status(200).json({
      success: true,
      data: health,
    });
  } catch (err) {
    sendHttpError(res, err, NER_ERROR_OPTIONS);
  }
}

export async function postNerRedactHandler(req: Request, res: Response): Promise<void> {
  const ctx = extractRequestAuditContext(req);
  const parsed = RedactInputSchema.safeParse(req.body);
  if (!parsed.success) {
    sendHttpError(
      res,
      new InvalidInputError(parsed.error.issues[0]?.message ?? 'Invalid NER redaction payload.'),
      NER_ERROR_OPTIONS
    );
    return;
  }

  try {
    const result = await redactTextWithNerService(parsed.data.text);
    recordBestEffortAuditEvent({
      actorUserId: req.authUser?.userId ?? null,
      eventType: 'AUDIT',
      action: 'NER_TEXT_REDACTED',
      resourceType: 'NER_SERVICE',
      resourceId: result.model,
      outcome: 'SUCCESS',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
      metadata: {
        entityCount: result.entity_count,
        labels: [...new Set(result.entities.map((e) => e.label))],
        durationMs: result.duration_ms,
      },
    });
    res.status(200).json(result);
  } catch (err) {
    recordBestEffortAuditEvent({
      actorUserId: req.authUser?.userId ?? null,
      eventType: 'AUDIT',
      action: 'NER_REDACTION_FAILED_CLOSED',
      resourceType: 'NER_SERVICE',
      resourceId: 'ner_service',
      outcome: 'FAILURE',
      reasonCode: err instanceof Error ? err.name : 'NER_ERROR',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
    });
    sendHttpError(res, err, NER_ERROR_OPTIONS);
  }
}
