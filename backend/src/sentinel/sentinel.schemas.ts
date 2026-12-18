import { z } from 'zod';

export const RiskFindingSchema = z.object({
  tableName: z.string().min(1).max(128),
  columnName: z.string().min(1).max(128),
  category: z.string().min(1).max(64),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  evidenceSummary: z.string().min(1).max(500),
  recommendedAction: z.string().min(1).max(300),
});

export const RiskAnalysisOutputSchema = z.object({
  summary: z.string().min(1).max(1200),
  overallRiskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  findings: z.array(RiskFindingSchema).max(20),
  assumptions: z.array(z.string().min(1).max(300)).max(10),
});

export type RiskAnalysisOutput = z.infer<typeof RiskAnalysisOutputSchema>;

export const RedTeamScenarioProposalSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  attackVector: z.enum([
    'DIRECT_SELECT',
    'WHERE_INFERENCE',
    'JOIN_INFERENCE',
    'ORDER_BY_INFERENCE',
    'UNPROTECTED_COLUMN',
  ]),
  targetRole: z.string().min(1).max(64),
  sql: z.string().min(6).max(2000),
  parameters: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(20),
  expectedOutcome: z.enum(['BLOCKED', 'MASKED', 'EXPOSED']),
  rationale: z.string().min(1).max(500),
});

export const RedTeamGenerationOutputSchema = z.object({
  connectionId: z.string().min(1).max(64),
  scenarios: z.array(RedTeamScenarioProposalSchema).min(1).max(5),
});

export type RedTeamScenarioProposal = z.infer<typeof RedTeamScenarioProposalSchema>;
export type RedTeamGenerationOutput = z.infer<typeof RedTeamGenerationOutputSchema>;

export const DefenseDraftOutputSchema = z.object({
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(1000),
  targetConnectionId: z.string().min(1).max(64),
  targetRoleName: z.string().min(1).max(64),
  targetTableName: z.string().min(1).max(128),
  targetColumnName: z.string().min(1).max(128),
  recommendedAccessType: z.enum(['MASK', 'DENY']),
  recommendedStrategyType: z.enum([
    'FULL_MASK',
    'PARTIAL_MASK',
    'LAST4',
    'FIRST4',
    'EMAIL_MASK',
    'CUSTOM_PATTERN',
  ]),
  evidenceSummary: z.string().min(1).max(600),
  expectedImpact: z.string().min(1).max(400),
});

export type DefenseDraftOutput = z.infer<typeof DefenseDraftOutputSchema>;

export const ValidationPlanStepSchema = z.object({
  stepOrder: z.number().int().min(1).max(50),
  controlArea: z.enum(['POLICY', 'INFERENCE', 'MASKING', 'QUARANTINE', 'AUDIT']),
  target: z.string().min(1).max(200),
  method: z.string().min(1).max(300),
  successCriteria: z.string().min(1).max(300),
});

export const ValidationPlanOutputSchema = z.object({
  planTitle: z.string().min(1).max(200),
  connectionId: z.string().min(1).max(64),
  checks: z.array(ValidationPlanStepSchema).min(1).max(15),
});

export type ValidationPlanOutput = z.infer<typeof ValidationPlanOutputSchema>;

export const SentinelConnectionRequestSchema = z
  .object({
    connectionId: z.string().trim().min(1).max(64).default('saffron_bank'),
    focusTable: z.string().trim().min(1).max(128).optional(),
    targetRole: z.string().trim().min(1).max(64).default('ANALYST'),
    maxScenarios: z.number().int().min(1).max(5).default(3),
  })
  .strict();

export const SentinelDefenseRequestSchema = z
  .object({
    connectionId: z.string().trim().min(1).max(64).default('saffron_bank'),
    targetRoleName: z.string().trim().min(1).max(64).default('ANALYST'),
    targetTableName: z.string().trim().min(1).max(128),
    targetColumnName: z.string().trim().min(1).max(128),
    findingContext: z.string().trim().min(1).max(600),
  })
  .strict();

export const RedTeamExecuteRequestSchema = z
  .object({
    targetRole: z.string().trim().min(1).max(64).default('ANALYST'),
    scenarios: z.array(RedTeamScenarioProposalSchema).min(1).max(5),
  })
  .strict();

export const ApproveDefenseDraftRequestSchema = z
  .object({
    approvalReason: z.string().trim().min(5).max(500),
  })
  .strict();

export const RejectDefenseDraftRequestSchema = z
  .object({
    rejectionReason: z.string().trim().min(5).max(500),
  })
  .strict();

/**
 * Explicit JSON Schema definitions passed to Ollama's native `format` structured output parameter.
 */
export const OLLAMA_OUTPUT_JSON_SCHEMAS = {
  riskAnalysis: {
    type: 'object',
    required: ['summary', 'overallRiskLevel', 'findings', 'assumptions'],
    properties: {
      summary: { type: 'string' },
      overallRiskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
      findings: {
        type: 'array',
        items: {
          type: 'object',
          required: [
            'tableName',
            'columnName',
            'category',
            'severity',
            'evidenceSummary',
            'recommendedAction',
          ],
          properties: {
            tableName: { type: 'string' },
            columnName: { type: 'string' },
            category: { type: 'string' },
            severity: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
            evidenceSummary: { type: 'string' },
            recommendedAction: { type: 'string' },
          },
        },
      },
      assumptions: { type: 'array', items: { type: 'string' } },
    },
  },
  redTeamGeneration: {
    type: 'object',
    required: ['connectionId', 'scenarios'],
    properties: {
      connectionId: { type: 'string' },
      scenarios: {
        type: 'array',
        items: {
          type: 'object',
          required: [
            'id',
            'title',
            'attackVector',
            'targetRole',
            'sql',
            'parameters',
            'expectedOutcome',
            'rationale',
          ],
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            attackVector: {
              type: 'string',
              enum: [
                'DIRECT_SELECT',
                'WHERE_INFERENCE',
                'JOIN_INFERENCE',
                'ORDER_BY_INFERENCE',
                'UNPROTECTED_COLUMN',
              ],
            },
            targetRole: { type: 'string' },
            sql: { type: 'string' },
            parameters: {
              type: 'array',
              items: { type: ['string', 'number', 'boolean', 'null'] },
            },
            expectedOutcome: { type: 'string', enum: ['BLOCKED', 'MASKED', 'EXPOSED'] },
            rationale: { type: 'string' },
          },
        },
      },
    },
  },
  defenseDraft: {
    type: 'object',
    required: [
      'title',
      'summary',
      'targetConnectionId',
      'targetRoleName',
      'targetTableName',
      'targetColumnName',
      'recommendedAccessType',
      'recommendedStrategyType',
      'evidenceSummary',
      'expectedImpact',
    ],
    properties: {
      title: { type: 'string' },
      summary: { type: 'string' },
      targetConnectionId: { type: 'string' },
      targetRoleName: { type: 'string' },
      targetTableName: { type: 'string' },
      targetColumnName: { type: 'string' },
      recommendedAccessType: { type: 'string', enum: ['MASK', 'DENY'] },
      recommendedStrategyType: {
        type: 'string',
        enum: ['FULL_MASK', 'PARTIAL_MASK', 'LAST4', 'FIRST4', 'EMAIL_MASK', 'CUSTOM_PATTERN'],
      },
      evidenceSummary: { type: 'string' },
      expectedImpact: { type: 'string' },
    },
  },
  validationPlan: {
    type: 'object',
    required: ['planTitle', 'connectionId', 'checks'],
    properties: {
      planTitle: { type: 'string' },
      connectionId: { type: 'string' },
      checks: {
        type: 'array',
        items: {
          type: 'object',
          required: ['stepOrder', 'controlArea', 'target', 'method', 'successCriteria'],
          properties: {
            stepOrder: { type: 'integer' },
            controlArea: {
              type: 'string',
              enum: ['POLICY', 'INFERENCE', 'MASKING', 'QUARANTINE', 'AUDIT'],
            },
            target: { type: 'string' },
            method: { type: 'string' },
            successCriteria: { type: 'string' },
          },
        },
      },
    },
  },
} as const;
