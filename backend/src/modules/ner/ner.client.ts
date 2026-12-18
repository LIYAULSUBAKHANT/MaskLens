import { z } from 'zod';
import { AppError } from '../../utils/app-error';

const DEFAULT_NER_SERVICE_URL = 'http://127.0.0.1:8001';
const DEFAULT_NER_TIMEOUT_MS = 5000;
export const NER_MAX_TEXT_LENGTH = 10_000;

export const NerEntitySchema = z.object({
  label: z.string().min(1).max(64),
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  source: z.enum(['spacy_ner', 'entity_ruler_verified', 'deterministic_validator']),
});

export const NerRedactResponseSchema = z.object({
  success: z.literal(true),
  redacted_text: z.string(),
  entity_count: z.number().int().min(0),
  entities: z.array(NerEntitySchema),
  model: z.string().min(1),
  duration_ms: z.number().min(0),
});

export const NerHealthResponseSchema = z.object({
  status: z.enum(['healthy', 'degraded']),
  service: z.string().optional(),
  model: z.string().min(1),
  loaded: z.boolean(),
  entity_ruler_enabled: z.boolean().optional(),
  supported_labels: z.array(z.string()).optional(),
  error: z.string().nullable().optional(),
});

export type NerRedactResponse = z.infer<typeof NerRedactResponseSchema>;
export type NerHealthResponse = z.infer<typeof NerHealthResponseSchema>;

export class NerServiceUnavailableError extends AppError {
  constructor(message: string) {
    super(message, 503, 'NER_SERVICE_UNAVAILABLE');
  }
}

export function resolveNerServiceConfig(): { baseUrl: string; timeoutMs: number } {
  const rawUrl = (process.env.NER_SERVICE_URL ?? DEFAULT_NER_SERVICE_URL).trim();
  let end = rawUrl.length;
  while (end > 0 && rawUrl.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  const baseUrl = rawUrl.slice(0, end);

  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new NerServiceUnavailableError('Invalid NER_SERVICE_URL configuration.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new NerServiceUnavailableError('NER_SERVICE_URL must use HTTP or HTTPS.');
  }

  const rawTimeout = Number(process.env.NER_TIMEOUT_MS ?? DEFAULT_NER_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 500 && rawTimeout <= 30000
      ? rawTimeout
      : DEFAULT_NER_TIMEOUT_MS;

  return { baseUrl, timeoutMs };
}

/**
 * Checks local FastAPI/spaCy NER microservice health without revealing internal host details.
 */
export async function checkNerServiceHealth(): Promise<NerHealthResponse> {
  const { baseUrl, timeoutMs } = resolveNerServiceConfig();

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new NerServiceUnavailableError(
      'Local NER redaction service is unreachable (fail-closed).'
    );
  }

  let jsonBody: unknown;
  try {
    jsonBody = await response.json();
  } catch {
    throw new NerServiceUnavailableError('Invalid health response from local NER service.');
  }

  const parsed = NerHealthResponseSchema.safeParse(jsonBody);
  if (!parsed.success) {
    throw new NerServiceUnavailableError('Malformed health payload from local NER service.');
  }

  if (!response.ok || !parsed.data.loaded) {
    throw new NerServiceUnavailableError(
      parsed.data.error || 'Local NER service model is not loaded (fail-closed).'
    );
  }

  return parsed.data;
}

/**
 * Sends input text to the local spaCy + EntityRuler microservice for PII redaction.
 * Strictly fails closed (HTTP 503) if the service is down, times out, or returns malformed payloads.
 * Never returns unredacted input text on failure and never logs raw input text.
 */
export async function redactTextWithNerService(text: string): Promise<NerRedactResponse> {
  const { baseUrl, timeoutMs } = resolveNerServiceConfig();

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/redact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new NerServiceUnavailableError(
      'NER redaction service is unavailable; failing closed without returning unredacted text.'
    );
  }

  if (!response.ok) {
    if (response.status === 422) {
      throw new AppError(
        'NER redaction input violated service length or schema limits.',
        400,
        'INVALID_NER_INPUT'
      );
    }
    throw new NerServiceUnavailableError(
      `NER redaction service returned HTTP ${response.status}; failing closed.`
    );
  }

  let jsonBody: unknown;
  try {
    jsonBody = await response.json();
  } catch {
    throw new NerServiceUnavailableError('NER service returned invalid JSON; failing closed.');
  }

  const parsed = NerRedactResponseSchema.safeParse(jsonBody);
  if (!parsed.success) {
    throw new NerServiceUnavailableError(
      'NER service response failed strict schema validation; failing closed.'
    );
  }

  return parsed.data;
}
