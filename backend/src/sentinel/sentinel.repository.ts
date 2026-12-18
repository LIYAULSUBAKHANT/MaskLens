import { getMetadataDatabase } from '../config/database';
import { AccessType, MaskingStrategyType } from '../modules/policies/policy.types';
import { ResourceNotFoundError } from '../utils/domain-errors';

export type SentinelDraftStatus =
  'PENDING_APPROVAL' | 'APPROVED_AND_VERIFIED' | 'REJECTED' | 'VERIFICATION_FAILED';

export interface SentinelDefenseDraftRecord {
  id: number;
  title: string;
  summary: string;
  connectionId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  columnClassificationId: number;
  roleId: number;
  roleName: string;
  recommendedAccessType: 'MASK' | 'DENY';
  recommendedStrategyType: MaskingStrategyType;
  maskingStrategyId: number | null;
  evidenceSummary: string;
  expectedImpact: string;
  reproducedScenario: Record<string, unknown> | null;
  simulationResult: Record<string, unknown>;
  sourceModel: string;
  status: SentinelDraftStatus;
  appliedPolicyId: number | null;
  replayResult: Record<string, unknown> | null;
  createdByUserId: number;
  createdByUsername: string;
  reviewedByUserId: number | null;
  reviewedByUsername: string | null;
  reviewReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

interface DraftRow {
  id: number;
  title: string;
  summary: string;
  connection_id: string;
  schema_name: string;
  table_name: string;
  column_name: string;
  column_classification_id: number;
  role_id: number;
  role_name: string;
  recommended_access_type: 'MASK' | 'DENY';
  recommended_strategy_type: MaskingStrategyType;
  masking_strategy_id: number | null;
  evidence_summary: string;
  expected_impact: string;
  reproduced_scenario_json: string | null;
  simulation_result_json: string;
  source_model: string;
  status: SentinelDraftStatus;
  applied_policy_id: number | null;
  replay_result_json: string | null;
  created_by_user_id: number;
  created_by_username: string;
  reviewed_by_user_id: number | null;
  reviewed_by_username: string | null;
  review_reason: string | null;
  created_at: string;
  reviewed_at: string | null;
}

function safeParseJson(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function mapDraftRow(row: DraftRow): SentinelDefenseDraftRecord {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    connectionId: row.connection_id,
    schemaName: row.schema_name,
    tableName: row.table_name,
    columnName: row.column_name,
    columnClassificationId: row.column_classification_id,
    roleId: row.role_id,
    roleName: row.role_name,
    recommendedAccessType: row.recommended_access_type,
    recommendedStrategyType: row.recommended_strategy_type,
    maskingStrategyId: row.masking_strategy_id,
    evidenceSummary: row.evidence_summary,
    expectedImpact: row.expected_impact,
    reproducedScenario: safeParseJson(row.reproduced_scenario_json),
    simulationResult: safeParseJson(row.simulation_result_json) ?? {},
    sourceModel: row.source_model,
    status: row.status,
    appliedPolicyId: row.applied_policy_id,
    replayResult: safeParseJson(row.replay_result_json),
    createdByUserId: row.created_by_user_id,
    createdByUsername: row.created_by_username,
    reviewedByUserId: row.reviewed_by_user_id,
    reviewedByUsername: row.reviewed_by_username,
    reviewReason: row.review_reason,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
  };
}

export function insertDefenseDraft(input: {
  title: string;
  summary: string;
  connectionId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  columnClassificationId: number;
  roleId: number;
  roleName: string;
  recommendedAccessType: Exclude<AccessType, 'ALLOW'>;
  recommendedStrategyType: MaskingStrategyType;
  maskingStrategyId: number | null;
  evidenceSummary: string;
  expectedImpact: string;
  reproducedScenario: Record<string, unknown> | null;
  simulationResult: Record<string, unknown>;
  sourceModel: string;
  createdByUserId: number;
  createdByUsername: string;
}): SentinelDefenseDraftRecord {
  const db = getMetadataDatabase();
  const res = db
    .prepare(
      `INSERT INTO sentinel_defense_drafts (
        title, summary, connection_id, schema_name, table_name, column_name,
        column_classification_id, role_id, role_name,
        recommended_access_type, recommended_strategy_type, masking_strategy_id,
        evidence_summary, expected_impact, reproduced_scenario_json, simulation_result_json,
        source_model, status, created_by_user_id, created_by_username
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?)`
    )
    .run(
      input.title,
      input.summary,
      input.connectionId,
      input.schemaName,
      input.tableName,
      input.columnName,
      input.columnClassificationId,
      input.roleId,
      input.roleName,
      input.recommendedAccessType,
      input.recommendedStrategyType,
      input.maskingStrategyId,
      input.evidenceSummary,
      input.expectedImpact,
      input.reproducedScenario ? JSON.stringify(input.reproducedScenario) : null,
      JSON.stringify(input.simulationResult),
      input.sourceModel,
      input.createdByUserId,
      input.createdByUsername
    );

  return findDefenseDraftById(Number(res.lastInsertRowid));
}

export function findDefenseDraftById(draftId: number): SentinelDefenseDraftRecord {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[number], DraftRow>('SELECT * FROM sentinel_defense_drafts WHERE id = ? LIMIT 1')
    .get(draftId);
  if (!row) {
    throw new ResourceNotFoundError(`Sentinel defense draft ${draftId} was not found.`);
  }
  return mapDraftRow(row);
}

export function listDefenseDrafts(status?: SentinelDraftStatus): SentinelDefenseDraftRecord[] {
  const db = getMetadataDatabase();
  const rows = status
    ? db
        .prepare<[SentinelDraftStatus], DraftRow>(
          'SELECT * FROM sentinel_defense_drafts WHERE status = ? ORDER BY id DESC LIMIT 100'
        )
        .all(status)
    : db
        .prepare<[], DraftRow>('SELECT * FROM sentinel_defense_drafts ORDER BY id DESC LIMIT 100')
        .all();

  return rows.map(mapDraftRow);
}

export function updateDefenseDraftDecision(input: {
  id: number;
  status: Exclude<SentinelDraftStatus, 'PENDING_APPROVAL'>;
  appliedPolicyId: number | null;
  replayResult: Record<string, unknown> | null;
  reviewedByUserId: number;
  reviewedByUsername: string;
  reviewReason: string;
}): SentinelDefenseDraftRecord {
  const db = getMetadataDatabase();
  db.prepare(
    `UPDATE sentinel_defense_drafts
     SET status = ?,
         applied_policy_id = ?,
         replay_result_json = ?,
         reviewed_by_user_id = ?,
         reviewed_by_username = ?,
         review_reason = ?,
         reviewed_at = datetime('now')
     WHERE id = ?`
  ).run(
    input.status,
    input.appliedPolicyId,
    input.replayResult ? JSON.stringify(input.replayResult) : null,
    input.reviewedByUserId,
    input.reviewedByUsername,
    input.reviewReason,
    input.id
  );

  return findDefenseDraftById(input.id);
}
