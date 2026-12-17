import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';

const BACKEND_ROOT = path.resolve(__dirname, '../..');
dotenv.config({ path: path.resolve(BACKEND_ROOT, '.env') });

export interface AuthConfig {
  jwtSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  accessTokenExpiresInSeconds: number;
  refreshTokenTtlDays: number;
  lockoutThreshold: number;
  lockoutWindowMinutes: number;
  lockoutDurationMinutes: number;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw || raw.trim() === '') {
    return fallback;
  }
  const num = Number(raw.trim());
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`[MaskLens] Invalid integer configuration for ${name}.`);
  }
  return num;
}

function parseExpiresInSeconds(raw: string | undefined, fallbackSeconds: number): number {
  if (!raw || raw.trim() === '') {
    return fallbackSeconds;
  }
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d+)(s|m|h)?$/i);
  if (!match) {
    throw new Error('[MaskLens] Invalid JWT_ACCESS_EXPIRES_IN format. Use e.g. 900s or 15m.');
  }
  const val = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  const seconds = unit === 'h' ? val * 3600 : unit === 'm' ? val * 60 : val;
  if (seconds < 60 || seconds > 3600) {
    throw new Error('[MaskLens] JWT_ACCESS_EXPIRES_IN must be between 60s and 3600s.');
  }
  return seconds;
}

export interface RuntimeSecurityConfig {
  environment: 'development' | 'test' | 'production' | string;
  isProduction: boolean;
  allowedOrigins: string[];
  trustProxy: boolean | number | string;
  apiRateLimitWindowMs: number;
  apiRateLimitMaxRequests: number;
}

const KNOWN_WEAK_SECRET_PATTERNS = [
  'replace-with-',
  'changeme',
  'your-secret',
  'jwt-secret',
  'dev-secret',
  'test-secret',
];

function isWeakSecret(secret: string): boolean {
  const lower = secret.toLowerCase();
  return KNOWN_WEAK_SECRET_PATTERNS.some((pattern) => lower.includes(pattern));
}

function isLoopbackHost(host: string): boolean {
  const clean = host.trim().toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

function parseTrustProxy(raw: string | undefined): boolean | number | string {
  if (!raw || raw.trim() === '' || raw.trim().toLowerCase() === 'false') {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === 'true') {
    return 1;
  }
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (hops >= 0 && hops <= 10) {
      return hops;
    }
  }
  if (trimmed === 'loopback' || trimmed === 'linklocal' || trimmed === 'uniquelocal') {
    return trimmed;
  }
  throw new Error('[MaskLens] Invalid TRUST_PROXY value. Use false, loopback, or hop integer (0-10).');
}

function parseAllowedOrigins(isProduction: boolean): string[] {
  const rawCombined = process.env.ALLOWED_ORIGINS?.trim() || process.env.FRONTEND_URL?.trim() || '';
  if (!rawCombined) {
    if (isProduction) {
      throw new Error(
        '[MaskLens] Fatal startup error: ALLOWED_ORIGINS or FRONTEND_URL must be explicitly set in production.'
      );
    }
    return ['http://localhost:5173'];
  }

  const origins = rawCombined
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  if (origins.length === 0) {
    throw new Error('[MaskLens] Fatal startup error: ALLOWED_ORIGINS contains no valid origins.');
  }

  for (const origin of origins) {
    if (origin === '*') {
      throw new Error(
        '[MaskLens] Fatal security error: Wildcard (*) CORS origin is prohibited when credentials are enabled.'
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(`[MaskLens] Invalid origin URL in ALLOWED_ORIGINS/FRONTEND_URL: "${origin}".`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`[MaskLens] Unsupported origin protocol "${parsed.protocol}" for CORS.`);
    }
    if (isProduction && parsed.protocol !== 'https:' && !isLoopbackHost(parsed.hostname)) {
      throw new Error(
        `[MaskLens] Production CORS requires HTTPS for non-loopback origin "${origin}".`
      );
    }
  }

  return Array.from(new Set(origins));
}

function validateProductionDatabaseConfig(isProduction: boolean): void {
  if (!isProduction) {
    return;
  }

  if (process.env.MASKLENS_PG_ENABLED?.trim().toLowerCase() === 'true') {
    const pgHost = process.env.PG_HOST?.trim() || '';
    const pgSsl = process.env.PG_SSL?.trim().toLowerCase() === 'true';
    const pgPass = process.env.PG_PASSWORD ?? '';
    if (!pgHost || !process.env.PG_DATABASE?.trim() || !process.env.PG_USER?.trim() || !pgPass) {
      throw new Error('[MaskLens] Production PostgreSQL adapter requires complete credentials.');
    }
    if (!pgSsl && !isLoopbackHost(pgHost) && process.env.ALLOW_PLAINTEXT_DB_INTERNAL !== 'true') {
      throw new Error(
        '[MaskLens] Production PostgreSQL adapter on non-loopback host requires PG_SSL=true.'
      );
    }
  }

  if (process.env.MASKLENS_MYSQL_ENABLED?.trim().toLowerCase() === 'true') {
    const myHost = process.env.MYSQL_HOST?.trim() || '';
    const mySsl = process.env.MYSQL_SSL?.trim().toLowerCase() === 'true';
    const myPass = process.env.MYSQL_PASSWORD ?? '';
    if (!myHost || !process.env.MYSQL_DATABASE?.trim() || !process.env.MYSQL_USER?.trim() || !myPass) {
      throw new Error('[MaskLens] Production MySQL adapter requires complete credentials.');
    }
    if (!mySsl && !isLoopbackHost(myHost) && process.env.ALLOW_PLAINTEXT_DB_INTERNAL !== 'true') {
      throw new Error(
        '[MaskLens] Production MySQL adapter on non-loopback host requires MYSQL_SSL=true.'
      );
    }
  }
}

let cachedConfig: AuthConfig | null = null;
let cachedRuntimeConfig: RuntimeSecurityConfig | null = null;

export function getRuntimeSecurityConfig(): RuntimeSecurityConfig {
  if (cachedRuntimeConfig) {
    return cachedRuntimeConfig;
  }

  const environment = process.env.NODE_ENV?.trim() || 'development';
  const isProduction = environment === 'production';

  const allowedOrigins = parseAllowedOrigins(isProduction);
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  validateProductionDatabaseConfig(isProduction);

  cachedRuntimeConfig = {
    environment,
    isProduction,
    allowedOrigins,
    trustProxy,
    apiRateLimitWindowMs: parsePositiveInt(
      process.env.API_RATE_LIMIT_WINDOW_MS,
      60000,
      'API_RATE_LIMIT_WINDOW_MS'
    ),
    apiRateLimitMaxRequests: parsePositiveInt(
      process.env.API_RATE_LIMIT_MAX,
      180,
      'API_RATE_LIMIT_MAX'
    ),
  };

  return cachedRuntimeConfig;
}

export function getAuthConfig(): AuthConfig {
  if (cachedConfig) {
    return cachedConfig;
  }

  const nodeEnv = process.env.NODE_ENV?.trim() || 'development';
  const rawSecret = process.env.JWT_SECRET?.trim() ?? '';

  if (nodeEnv === 'production') {
    if (rawSecret.length < 32 || isWeakSecret(rawSecret)) {
      throw new Error(
        '[MaskLens] Fatal startup error: strong non-placeholder JWT_SECRET (minimum 32 characters) must be configured in production.'
      );
    }
    if (rawSecret.length < 64) {
      console.warn('[MaskLens] Recommendation: use a 64+ character random hex JWT_SECRET in production.');
    }
  }

  const jwtIssuer = process.env.JWT_ISSUER?.trim() || 'masklens-auth';
  const jwtAudience = process.env.JWT_AUDIENCE?.trim() || 'masklens-api';
  if (!jwtIssuer || !jwtAudience) {
    throw new Error('[MaskLens] JWT_ISSUER and JWT_AUDIENCE must be non-empty.');
  }

  const jwtSecret =
    rawSecret.length >= 32 && !isWeakSecret(rawSecret)
      ? rawSecret
      : crypto.randomBytes(48).toString('hex');

  if ((rawSecret.length < 32 || isWeakSecret(rawSecret)) && nodeEnv !== 'production') {
    console.warn(
      '[MaskLens] JWT_SECRET not configured or placeholder in non-production; generated ephemeral session signing key.'
    );
  }

  cachedConfig = {
    jwtSecret,
    jwtIssuer,
    jwtAudience,
    accessTokenExpiresInSeconds: parseExpiresInSeconds(process.env.JWT_ACCESS_EXPIRES_IN, 900),
    refreshTokenTtlDays: parsePositiveInt(
      process.env.REFRESH_TOKEN_TTL_DAYS,
      7,
      'REFRESH_TOKEN_TTL_DAYS'
    ),
    lockoutThreshold: parsePositiveInt(
      process.env.AUTH_LOCKOUT_THRESHOLD,
      5,
      'AUTH_LOCKOUT_THRESHOLD'
    ),
    lockoutWindowMinutes: parsePositiveInt(
      process.env.AUTH_LOCKOUT_WINDOW_MINUTES,
      15,
      'AUTH_LOCKOUT_WINDOW_MINUTES'
    ),
    lockoutDurationMinutes: parsePositiveInt(
      process.env.AUTH_LOCKOUT_DURATION_MINUTES,
      15,
      'AUTH_LOCKOUT_DURATION_MINUTES'
    ),
    rateLimitWindowMs: parsePositiveInt(
      process.env.AUTH_RATE_LIMIT_WINDOW_MS,
      60000,
      'AUTH_RATE_LIMIT_WINDOW_MS'
    ),
    rateLimitMaxRequests: parsePositiveInt(
      process.env.AUTH_RATE_LIMIT_MAX,
      20,
      'AUTH_RATE_LIMIT_MAX'
    ),
  };

  return cachedConfig;
}
