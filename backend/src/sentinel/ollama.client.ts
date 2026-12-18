import { z } from 'zod';
import { AppError } from '../utils/app-error';

export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_MODEL = 'qwen3.5:9b';
const DEFAULT_OLLAMA_TIMEOUT_MS = 60_000;
const MAX_TOOL_ROUNDS = 4;

export class SentinelUnavailableError extends AppError {
  constructor(message: string) {
    super(message, 503, 'SENTINEL_LLM_UNAVAILABLE');
  }
}

export class SentinelTimeoutError extends AppError {
  constructor(message: string) {
    super(message, 504, 'SENTINEL_LLM_TIMEOUT');
  }
}

export class SentinelInvalidOutputError extends AppError {
  constructor(message: string) {
    super(message, 502, 'SENTINEL_INVALID_LLM_OUTPUT');
  }
}

export interface OllamaRuntimeConfig {
  enabled: boolean;
  baseUrl: string;
  defaultModel: string;
  fallbackModels: string[];
  timeoutMs: number;
}

export function resolveOllamaConfig(): OllamaRuntimeConfig {
  const rawEnabled = (process.env.SENTINEL_AI_ENABLED ?? 'true').trim().toLowerCase();
  const enabled = rawEnabled !== 'false' && rawEnabled !== '0' && rawEnabled !== 'no';

  const rawUrl = (process.env.OLLAMA_BASE_URL ?? DEFAULT_OLLAMA_BASE_URL).trim();
  let end = rawUrl.length;
  while (end > 0 && rawUrl.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  const baseUrl = rawUrl.slice(0, end);

  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new SentinelUnavailableError('Invalid OLLAMA_BASE_URL configuration.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SentinelUnavailableError('OLLAMA_BASE_URL must use HTTP or HTTPS.');
  }

  const defaultModel =
    (process.env.SENTINEL_AI_MODEL ?? process.env.OLLAMA_MODEL ?? DEFAULT_OLLAMA_MODEL).trim() ||
    DEFAULT_OLLAMA_MODEL;
  const fallbackModels = (process.env.OLLAMA_FALLBACK_MODELS ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m.length > 0 && m !== defaultModel);

  const rawTimeout = Number(
    process.env.SENTINEL_AI_TIMEOUT_MS ?? process.env.OLLAMA_TIMEOUT_MS ?? DEFAULT_OLLAMA_TIMEOUT_MS
  );
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 1000 && rawTimeout <= 180_000
      ? rawTimeout
      : DEFAULT_OLLAMA_TIMEOUT_MS;

  return {
    enabled,
    baseUrl,
    defaultModel,
    fallbackModels,
    timeoutMs,
  };
}

const OllamaTagsSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string(),
        model: z.string().optional(),
      })
    )
    .default([]),
});

const OllamaToolCallSchema = z.object({
  function: z.object({
    name: z.string(),
    arguments: z.union([z.record(z.string(), z.unknown()), z.string()]).default({}),
  }),
});

const OllamaChatResponseSchema = z.object({
  model: z.string().optional(),
  message: z.object({
    role: z.string(),
    content: z.string().optional().default(''),
    tool_calls: z.array(OllamaToolCallSchema).optional(),
  }),
});

export interface OllamaToolSpec {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export type ToolExecutor = (
  toolName: string,
  args: Record<string, unknown>
) => Promise<Record<string, unknown>> | Record<string, unknown>;

export interface OllamaAvailabilityResult {
  available: boolean;
  baseUrl: string;
  configuredModel: string;
  selectedModel: string;
  installedModels: string[];
}

function isAbortOrTimeoutError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'TimeoutError' ||
      err.name === 'AbortError' ||
      err.message.toLowerCase().includes('timeout') ||
      err.message.toLowerCase().includes('aborted'))
  );
}

/**
 * Verifies local Ollama runtime availability and selects either the configured default
 * model (qwen3.5:9b) or an explicitly configured smaller fallback only if locally installed.
 */
export async function checkOllamaAvailability(): Promise<OllamaAvailabilityResult> {
  const cfg = resolveOllamaConfig();
  if (!cfg.enabled) {
    throw new SentinelUnavailableError('SentinelAI is disabled by SENTINEL_AI_ENABLED=false.');
  }

  let response: Response;
  try {
    response = await fetch(`${cfg.baseUrl}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(Math.min(cfg.timeoutMs, 5000)),
    });
  } catch (err) {
    if (isAbortOrTimeoutError(err)) {
      throw new SentinelTimeoutError('Timed out connecting to local Ollama runtime.');
    }
    throw new SentinelUnavailableError(
      'Local Ollama runtime is unavailable. Ensure Ollama is running locally.'
    );
  }

  if (!response.ok) {
    throw new SentinelUnavailableError(
      `Local Ollama runtime returned HTTP ${response.status} on /api/tags.`
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new SentinelInvalidOutputError('Malformed JSON response from Ollama /api/tags.');
  }

  const parsed = OllamaTagsSchema.safeParse(body);
  if (!parsed.success) {
    throw new SentinelInvalidOutputError('Unexpected payload schema from Ollama /api/tags.');
  }

  const installedModels = parsed.data.models.map((m) => m.name);
  const installedSet = new Set(installedModels.map((n) => n.toLowerCase()));

  const candidates = [cfg.defaultModel, ...cfg.fallbackModels];
  const matched = candidates.find((candidate) => installedSet.has(candidate.toLowerCase()));

  if (!matched) {
    throw new SentinelUnavailableError(
      `Configured Ollama model "${cfg.defaultModel}" (and configured fallbacks) is not installed locally.`
    );
  }

  return {
    available: true,
    baseUrl: cfg.baseUrl,
    configuredModel: cfg.defaultModel,
    selectedModel: matched,
    installedModels,
  };
}

/**
 * Executes a real Ollama `/api/chat` call with JSON Schema structured output (`format`),
 * optional allowlisted tool calling, strict Zod output validation, and fail-closed errors.
 * Never fabricates fallback responses when Ollama is unreachable or emits malformed output.
 */
export async function executeStructuredOllamaChat<T>(params: {
  systemPrompt: string;
  userPrompt: string;
  jsonSchema: Record<string, unknown>;
  outputValidator: z.ZodType<T>;
  tools?: OllamaToolSpec[];
  executeTool?: ToolExecutor;
  modelOverride?: string;
}): Promise<{
  modelUsed: string;
  data: T;
  toolTrace: Array<{ toolName: string; ok: boolean }>;
}> {
  const cfg = resolveOllamaConfig();
  if (!cfg.enabled) {
    throw new SentinelUnavailableError('SentinelAI is disabled by SENTINEL_AI_ENABLED=false.');
  }
  let modelUsed = params.modelOverride?.trim() || cfg.defaultModel;

  if (!params.modelOverride) {
    const availability = await checkOllamaAvailability();
    modelUsed = availability.selectedModel;
  }

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: params.systemPrompt },
    { role: 'user', content: params.userPrompt },
  ];
  const toolTrace: Array<{ toolName: string; ok: boolean }> = [];

  let forceStructuredFinalPass = false;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
    const allowToolsThisRound =
      !forceStructuredFinalPass &&
      Boolean(params.tools && params.tools.length > 0) &&
      round < MAX_TOOL_ROUNDS;

    const requestPayload: Record<string, unknown> = {
      model: modelUsed,
      stream: false,
      think: false,
      messages,
      options: {
        temperature: 0.1,
        num_predict: 900,
      },
    };

    if (allowToolsThisRound && params.tools) {
      // Omit `format` while tools are offered so GBNF grammar does not suppress Ollama tool_calls
      requestPayload.tools = params.tools;
    } else {
      requestPayload.format = params.jsonSchema;
    }

    let response: Response;
    try {
      response = await fetch(`${cfg.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestPayload),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      if (isAbortOrTimeoutError(err)) {
        throw new SentinelTimeoutError('Ollama inference request timed out (fail-closed).');
      }
      throw new SentinelUnavailableError(
        'Failed to reach local Ollama inference service (fail-closed).'
      );
    }

    if (!response.ok) {
      throw new SentinelUnavailableError(
        `Ollama /api/chat failed with HTTP ${response.status} (fail-closed).`
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new SentinelInvalidOutputError('Ollama returned non-JSON HTTP response body.');
    }

    const parsedEnvelope = OllamaChatResponseSchema.safeParse(rawJson);
    if (!parsedEnvelope.success) {
      throw new SentinelInvalidOutputError(
        'Ollama chat response envelope failed strict schema validation.'
      );
    }

    const msg = parsedEnvelope.data.message;

    if (msg.tool_calls && msg.tool_calls.length > 0) {
      if (!params.executeTool || round >= MAX_TOOL_ROUNDS) {
        throw new SentinelInvalidOutputError(
          'Model exceeded bounded tool-calling rounds without producing structured output.'
        );
      }

      messages.push({
        role: 'assistant',
        content: msg.content || '',
        tool_calls: msg.tool_calls,
      });

      for (const call of msg.tool_calls) {
        const toolName = call.function.name;
        let parsedArgs: Record<string, unknown> = {};
        if (typeof call.function.arguments === 'string') {
          try {
            const tmp = JSON.parse(call.function.arguments) as unknown;
            if (typeof tmp === 'object' && tmp !== null && !Array.isArray(tmp)) {
              parsedArgs = tmp as Record<string, unknown>;
            }
          } catch {
            parsedArgs = {};
          }
        } else {
          parsedArgs = call.function.arguments;
        }

        try {
          const toolResult = await params.executeTool(toolName, parsedArgs);
          toolTrace.push({ toolName, ok: true });
          messages.push({
            role: 'tool',
            name: toolName,
            content: JSON.stringify(toolResult),
          });
        } catch (err) {
          toolTrace.push({ toolName, ok: false });
          messages.push({
            role: 'tool',
            name: toolName,
            content: JSON.stringify({
              error: err instanceof Error ? err.message : 'Tool rejected or unavailable.',
            }),
          });
        }
      }
      continue;
    }

    const rawContent = msg.content.trim();
    if (!rawContent) {
      if (allowToolsThisRound) {
        forceStructuredFinalPass = true;
        messages.push({
          role: 'user',
          content: 'Now output ONLY valid JSON strictly matching the required schema.',
        });
        continue;
      }
      throw new SentinelInvalidOutputError('Ollama returned an empty assistant response.');
    }

    let structuredPayload: unknown;
    try {
      structuredPayload = JSON.parse(rawContent);
    } catch {
      if (allowToolsThisRound) {
        forceStructuredFinalPass = true;
        messages.push({ role: 'assistant', content: rawContent });
        messages.push({
          role: 'user',
          content:
            'Convert the verified findings into ONLY valid JSON strictly matching the required schema.',
        });
        continue;
      }
      throw new SentinelInvalidOutputError(
        'Ollama response content is not valid JSON matching the requested schema.'
      );
    }

    const validated = params.outputValidator.safeParse(structuredPayload);
    if (!validated.success) {
      if (allowToolsThisRound) {
        forceStructuredFinalPass = true;
        messages.push({ role: 'assistant', content: rawContent });
        messages.push({
          role: 'user',
          content:
            'Reformat the verified findings as ONLY valid JSON strictly conforming to every required field in the schema.',
        });
        continue;
      }
      throw new SentinelInvalidOutputError(
        `Ollama structured JSON failed Zod validation: ${validated.error.issues
          .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
          .join('; ')}`
      );
    }

    return {
      modelUsed: parsedEnvelope.data.model ?? modelUsed,
      data: validated.data,
      toolTrace,
    };
  }

  throw new SentinelInvalidOutputError(
    'SentinelAI could not finalize a valid structured JSON response.'
  );
}
