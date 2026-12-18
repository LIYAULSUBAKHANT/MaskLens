import { Request, Response, Router } from 'express';
import { sendHttpError } from '../middleware/error.middleware';
import { authenticateToken, requirePermission } from '../middleware/auth.middleware';
import { extractRequestAuditContext } from '../modules/audit/audit.service';
import { InvalidInputError, UnauthorizedError } from '../utils/domain-errors';
import {
  approveAndApplyDefenseDraft,
  createDefenseApprovalDraft,
  DefenseActorContext,
  listDefenseApprovalDrafts,
  rejectDefenseDraft,
} from '../sentinel/defense-approval.service';
import { executeRedTeamSuite } from '../sentinel/redteam.engine';
import {
  ApproveDefenseDraftRequestSchema,
  RedTeamExecuteRequestSchema,
  RejectDefenseDraftRequestSchema,
  SentinelConnectionRequestSchema,
  SentinelDefenseRequestSchema,
} from '../sentinel/sentinel.schemas';
import {
  draftSentinelDefenseRecommendation,
  generateSentinelRedTeamScenarios,
  generateSentinelValidationPlan,
  getSentinelHealth,
  runSentinelRiskAnalysis,
} from '../sentinel/sentinel.service';

const SENTINEL_ERROR_OPTIONS = {
  contextLabel: 'SentinelAI gateway',
  fallbackMessage: 'SentinelAI security operation failed safely.',
  fallbackCode: 'SENTINEL_ERROR',
} as const;

function buildActor(req: Request): DefenseActorContext {
  if (!req.authUser) {
    throw new UnauthorizedError('Authentication required.');
  }
  const ctx = extractRequestAuditContext(req);
  return {
    userId: req.authUser.userId,
    username: req.authUser.username,
    requestId: ctx.requestId,
    sourceIp: ctx.sourceIp,
  };
}

const router = Router();

router.get('/health', authenticateToken, requirePermission('POLICY_VIEW'), async (_req, res) => {
  try {
    const status = await getSentinelHealth();
    res.status(200).json({ success: true, data: status });
  } catch (err) {
    sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
  }
});

router.post(
  '/analyze',
  authenticateToken,
  requirePermission('POLICY_VIEW'),
  async (req: Request, res: Response) => {
    const parsed = SentinelConnectionRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendHttpError(
        res,
        new InvalidInputError(parsed.error.issues[0]?.message ?? 'Invalid analysis request.'),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    try {
      const output = await runSentinelRiskAnalysis({
        connectionId: parsed.data.connectionId,
        focusTable: parsed.data.focusTable,
      });
      res.status(200).json({ success: true, data: output });
    } catch (err) {
      sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
    }
  }
);

router.post(
  '/redteam/generate',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  async (req: Request, res: Response) => {
    const parsed = SentinelConnectionRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendHttpError(
        res,
        new InvalidInputError(parsed.error.issues[0]?.message ?? 'Invalid red-team request.'),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    try {
      const output = await generateSentinelRedTeamScenarios(parsed.data);
      res.status(200).json({ success: true, data: output });
    } catch (err) {
      sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
    }
  }
);

router.post(
  '/redteam/execute',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  (req: Request, res: Response) => {
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const connectionId =
      typeof body.connectionId === 'string' && body.connectionId.trim()
        ? body.connectionId.trim()
        : 'saffron_bank';
    const parsed = RedTeamExecuteRequestSchema.safeParse({
      targetRole: body.targetRole ?? 'ANALYST',
      scenarios: body.scenarios,
    });

    if (!parsed.success) {
      sendHttpError(
        res,
        new InvalidInputError(
          parsed.error.issues[0]?.message ?? 'Invalid red-team execution payload.'
        ),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    try {
      const suite = executeRedTeamSuite({
        connectionId,
        scenarios: parsed.data.scenarios,
      });
      res.status(200).json({ success: true, data: suite });
    } catch (err) {
      sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
    }
  }
);

router.post(
  '/defense/draft',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  async (req: Request, res: Response) => {
    const parsed = SentinelDefenseRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendHttpError(
        res,
        new InvalidInputError(parsed.error.issues[0]?.message ?? 'Invalid defense draft request.'),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    try {
      const actor = buildActor(req);
      const llmDraft = await draftSentinelDefenseRecommendation(parsed.data);
      const savedDraft = createDefenseApprovalDraft({
        recommendation: llmDraft.result,
        sourceModel: llmDraft.modelUsed,
        actor,
      });
      res.status(201).json({
        success: true,
        data: {
          draft: savedDraft,
          toolTrace: llmDraft.toolTrace,
        },
      });
    } catch (err) {
      sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
    }
  }
);

router.post(
  '/validation-plan',
  authenticateToken,
  requirePermission('POLICY_VIEW'),
  async (req: Request, res: Response) => {
    const parsed = SentinelConnectionRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendHttpError(
        res,
        new InvalidInputError(
          parsed.error.issues[0]?.message ?? 'Invalid validation plan request.'
        ),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    try {
      const plan = await generateSentinelValidationPlan({
        connectionId: parsed.data.connectionId,
        focusTable: parsed.data.focusTable,
      });
      res.status(200).json({ success: true, data: plan });
    } catch (err) {
      sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
    }
  }
);

router.get('/drafts', authenticateToken, requirePermission('POLICY_VIEW'), (_req, res) => {
  try {
    const drafts = listDefenseApprovalDrafts();
    res.status(200).json({ success: true, count: drafts.length, data: drafts });
  } catch (err) {
    sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
  }
});

router.post(
  '/drafts/:id/approve',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  (req: Request, res: Response) => {
    const draftId = Number(req.params.id);
    if (!Number.isInteger(draftId) || draftId <= 0) {
      sendHttpError(
        res,
        new InvalidInputError('Invalid defense draft id.'),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    const parsed = ApproveDefenseDraftRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendHttpError(
        res,
        new InvalidInputError(parsed.error.issues[0]?.message ?? 'approvalReason is required.'),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    try {
      const actor = buildActor(req);
      const outcome = approveAndApplyDefenseDraft({
        draftId,
        approvalReason: parsed.data.approvalReason,
        actor,
      });
      res.status(200).json({ success: true, data: outcome });
    } catch (err) {
      sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
    }
  }
);

router.post(
  '/drafts/:id/reject',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  (req: Request, res: Response) => {
    const draftId = Number(req.params.id);
    if (!Number.isInteger(draftId) || draftId <= 0) {
      sendHttpError(
        res,
        new InvalidInputError('Invalid defense draft id.'),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    const parsed = RejectDefenseDraftRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendHttpError(
        res,
        new InvalidInputError(parsed.error.issues[0]?.message ?? 'rejectionReason is required.'),
        SENTINEL_ERROR_OPTIONS
      );
      return;
    }

    try {
      const actor = buildActor(req);
      const rejected = rejectDefenseDraft({
        draftId,
        rejectionReason: parsed.data.rejectionReason,
        actor,
      });
      res.status(200).json({ success: true, data: rejected });
    } catch (err) {
      sendHttpError(res, err, SENTINEL_ERROR_OPTIONS);
    }
  }
);

export default router;
