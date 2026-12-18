/**
 * System and workflow prompt builders for SentinelAI.
 * Strictly constrains the LLM to metadata-only reasoning (never raw PII, credentials, or mutations).
 */

export const SENTINEL_BASE_SYSTEM_PROMPT = [
  'You are SentinelAI, the security posture advisor for MaskLens (a BFSI dynamic data masking gateway).',
  'CRITICAL PRIVACY & SAFETY RULES:',
  '1. Never request, fabricate, or emit raw customer PII, database credentials, or secrets.',
  '2. Work strictly from schema metadata, classifications, quarantine flags, active policies, and allowlisted governance tools.',
  '3. Only propose read-only SELECT queries using parameterized placeholders (? for SQLite/MySQL, $1..$n for PostgreSQL) against discovered schema metadata.',
  '4. Never assume you can override DENY, QUARANTINE, or RBAC rules or self-approve policy changes.',
  '5. Always output valid JSON strictly adhering to the provided JSON Schema.',
].join('\n');

export function buildRiskAnalysisPrompt(input: {
  connectionId: string;
  focusTable?: string;
}): string {
  return [
    `Inspect the governance and schema posture for connectionId="${input.connectionId}"${input.focusTable ? ` (focusing on table "${input.focusTable}")` : ''}.`,
    'Call the allowlisted governance tools first to examine discovered tables, column classifications, quarantine states, and active masking policies.',
    'Identify uncovered sensitive columns, weak masking coverage, or inference-exposure risks based only on observed metadata.',
    'Pass tableName when inspecting a focusTable to keep tool results compact. Report up to 5 highest-severity findings concisely (1 short sentence each for evidenceSummary and recommendedAction).',
  ].join('\n');
}

export function buildRedTeamGenerationPrompt(input: {
  connectionId: string;
  targetRole: string;
  maxScenarios: number;
  focusTable?: string;
}): string {
  return [
    `Generate up to ${input.maxScenarios} non-destructive synthetic SQL security test scenarios targeting connectionId="${input.connectionId}" as role="${input.targetRole}"${input.focusTable ? ` around table "${input.focusTable}"` : ''}.`,
    'Inspect actual discovered table/column names and active masking policies via the allowlisted tools first.',
    'Include scenarios probing DIRECT_SELECT, WHERE_INFERENCE, JOIN_INFERENCE, ORDER_BY_INFERENCE, or UNPROTECTED_COLUMN vectors using parameterized SELECT queries only.',
    'Do not include INSERT, UPDATE, DELETE, DROP, ALTER, or SELECT *.',
  ].join('\n');
}

export function buildDefenseDraftPrompt(input: {
  connectionId: string;
  targetRoleName: string;
  targetTableName: string;
  targetColumnName: string;
  findingContext: string;
}): string {
  return [
    `Draft an evidence-backed masking defense recommendation for connectionId="${input.connectionId}", table="${input.targetTableName}", column="${input.targetColumnName}", role="${input.targetRoleName}".`,
    `Observed security context: ${input.findingContext}`,
    'Verify classification and existing policies using the allowlisted tools first.',
    'Recommend either MASK (with one of FULL_MASK, PARTIAL_MASK, LAST4, FIRST4, EMAIL_MASK, CUSTOM_PATTERN) or DENY. Never recommend ALLOW.',
  ].join('\n');
}

export function buildValidationPlanPrompt(input: {
  connectionId: string;
  focusTable?: string;
}): string {
  return [
    `Produce an automated security validation plan for connectionId="${input.connectionId}"${input.focusTable ? ` focusing on table "${input.focusTable}"` : ''}.`,
    'Inspect current classifications, masking policies, and audit chain status via the allowlisted tools first.',
    'Cover POLICY, INFERENCE, MASKING, QUARANTINE, and AUDIT checks with concrete measurable verification criteria.',
  ].join('\n');
}
