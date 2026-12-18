import {
  checkOllamaAvailability,
  executeStructuredOllamaChat,
  OllamaAvailabilityResult,
} from './ollama.client';
import {
  buildDefenseDraftPrompt,
  buildRedTeamGenerationPrompt,
  buildRiskAnalysisPrompt,
  buildValidationPlanPrompt,
  SENTINEL_BASE_SYSTEM_PROMPT,
} from './sentinel.prompts';
import {
  DefenseDraftOutput,
  DefenseDraftOutputSchema,
  OLLAMA_OUTPUT_JSON_SCHEMAS,
  RedTeamGenerationOutput,
  RedTeamGenerationOutputSchema,
  RiskAnalysisOutput,
  RiskAnalysisOutputSchema,
  ValidationPlanOutput,
  ValidationPlanOutputSchema,
} from './sentinel.schemas';
import { executeAllowlistedSentinelTool, SENTINEL_ALLOWLISTED_TOOLS } from './sentinel.tools';

export interface SentinelExecutionEnvelope<T> {
  modelUsed: string;
  toolTrace: Array<{ toolName: string; ok: boolean }>;
  result: T;
}

export async function getSentinelHealth(): Promise<OllamaAvailabilityResult> {
  return checkOllamaAvailability();
}

export async function runSentinelRiskAnalysis(input: {
  connectionId: string;
  focusTable?: string;
}): Promise<SentinelExecutionEnvelope<RiskAnalysisOutput>> {
  const res = await executeStructuredOllamaChat({
    systemPrompt: SENTINEL_BASE_SYSTEM_PROMPT,
    userPrompt: buildRiskAnalysisPrompt(input),
    jsonSchema: OLLAMA_OUTPUT_JSON_SCHEMAS.riskAnalysis,
    outputValidator: RiskAnalysisOutputSchema,
    tools: SENTINEL_ALLOWLISTED_TOOLS,
    executeTool: executeAllowlistedSentinelTool,
  });
  return {
    modelUsed: res.modelUsed,
    toolTrace: res.toolTrace,
    result: res.data,
  };
}

export async function generateSentinelRedTeamScenarios(input: {
  connectionId: string;
  targetRole: string;
  maxScenarios: number;
  focusTable?: string;
}): Promise<SentinelExecutionEnvelope<RedTeamGenerationOutput>> {
  const res = await executeStructuredOllamaChat({
    systemPrompt: SENTINEL_BASE_SYSTEM_PROMPT,
    userPrompt: buildRedTeamGenerationPrompt(input),
    jsonSchema: OLLAMA_OUTPUT_JSON_SCHEMAS.redTeamGeneration,
    outputValidator: RedTeamGenerationOutputSchema,
    tools: SENTINEL_ALLOWLISTED_TOOLS,
    executeTool: executeAllowlistedSentinelTool,
  });
  return {
    modelUsed: res.modelUsed,
    toolTrace: res.toolTrace,
    result: res.data,
  };
}

export async function draftSentinelDefenseRecommendation(input: {
  connectionId: string;
  targetRoleName: string;
  targetTableName: string;
  targetColumnName: string;
  findingContext: string;
}): Promise<SentinelExecutionEnvelope<DefenseDraftOutput>> {
  const res = await executeStructuredOllamaChat({
    systemPrompt: SENTINEL_BASE_SYSTEM_PROMPT,
    userPrompt: buildDefenseDraftPrompt(input),
    jsonSchema: OLLAMA_OUTPUT_JSON_SCHEMAS.defenseDraft,
    outputValidator: DefenseDraftOutputSchema,
    tools: SENTINEL_ALLOWLISTED_TOOLS,
    executeTool: executeAllowlistedSentinelTool,
  });
  return {
    modelUsed: res.modelUsed,
    toolTrace: res.toolTrace,
    result: res.data,
  };
}

export async function generateSentinelValidationPlan(input: {
  connectionId: string;
  focusTable?: string;
}): Promise<SentinelExecutionEnvelope<ValidationPlanOutput>> {
  const res = await executeStructuredOllamaChat({
    systemPrompt: SENTINEL_BASE_SYSTEM_PROMPT,
    userPrompt: buildValidationPlanPrompt(input),
    jsonSchema: OLLAMA_OUTPUT_JSON_SCHEMAS.validationPlan,
    outputValidator: ValidationPlanOutputSchema,
    tools: SENTINEL_ALLOWLISTED_TOOLS,
    executeTool: executeAllowlistedSentinelTool,
  });
  return {
    modelUsed: res.modelUsed,
    toolTrace: res.toolTrace,
    result: res.data,
  };
}
