import { InvalidInputError } from '../../services/schema-scanner.service';
import { MaskingStrategyType } from './policy.types';

export type ValidatedMaskingConfig = Record<string, unknown>;

const ALLOWED_STRATEGY_TYPES = new Set<MaskingStrategyType>([
  'FULL_MASK',
  'PARTIAL_MASK',
  'LAST4',
  'FIRST4',
  'EMAIL_MASK',
  'CUSTOM_PATTERN',
]);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function parseMaskCharacter(raw: unknown, fallback: string): string {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'string') {
    throw new InvalidInputError('maskCharacter must be a single character string.');
  }
  const chars = Array.from(raw);
  if (chars.length !== 1 || /\s/.test(chars[0])) {
    throw new InvalidInputError('maskCharacter must be exactly 1 non-whitespace character.');
  }
  return chars[0];
}

function parseBoundedInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
  fieldName: string
): number {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    throw new InvalidInputError(`${fieldName} must be an integer between ${min} and ${max}.`);
  }
  return raw;
}

function parseBoolean(raw: unknown, fallback: boolean, fieldName: string): boolean {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'boolean') {
    throw new InvalidInputError(`${fieldName} must be a boolean.`);
  }
  return raw;
}

/**
 * Strictly validates masking strategy configuration without allowing unsafe regex or code execution.
 */
export function validateStrategyConfiguration(
  strategyType: MaskingStrategyType,
  rawConfig: unknown
): ValidatedMaskingConfig {
  if (!ALLOWED_STRATEGY_TYPES.has(strategyType)) {
    throw new InvalidInputError(`Unsupported masking strategy type: ${String(strategyType)}.`);
  }

  if (!isPlainRecord(rawConfig)) {
    throw new InvalidInputError('Strategy configuration must be a JSON object.');
  }

  switch (strategyType) {
    case 'FULL_MASK': {
      const maskCharacter = parseMaskCharacter(rawConfig.maskCharacter, 'X');
      const preserveLength = parseBoolean(rawConfig.preserveLength, true, 'preserveLength');
      const fixedMaskLength = parseBoundedInt(
        rawConfig.fixedMaskLength,
        8,
        1,
        32,
        'fixedMaskLength'
      );
      return preserveLength
        ? { maskCharacter, preserveLength: true }
        : { maskCharacter, preserveLength: false, fixedMaskLength };
    }

    case 'PARTIAL_MASK': {
      const visiblePrefix = parseBoundedInt(rawConfig.visiblePrefix, 2, 0, 16, 'visiblePrefix');
      const visibleSuffix = parseBoundedInt(rawConfig.visibleSuffix, 2, 0, 16, 'visibleSuffix');
      const maskCharacter = parseMaskCharacter(rawConfig.maskCharacter, 'X');
      return { visiblePrefix, visibleSuffix, maskCharacter };
    }

    case 'LAST4':
    case 'FIRST4': {
      const maskCharacter = parseMaskCharacter(rawConfig.maskCharacter, 'X');
      return { maskCharacter };
    }

    case 'EMAIL_MASK': {
      const maskCharacter = parseMaskCharacter(rawConfig.maskCharacter, '*');
      const maskCount = parseBoundedInt(rawConfig.maskCount, 3, 1, 8, 'maskCount');
      return { maskCharacter, maskCount };
    }

    case 'CUSTOM_PATTERN': {
      const mode = rawConfig.mode;
      const maskCharacter = parseMaskCharacter(rawConfig.maskCharacter, '*');
      const preserveSeparators = parseBoolean(
        rawConfig.preserveSeparators,
        true,
        'preserveSeparators'
      );

      if (mode === 'KEEP_LAST_N_ALNUM' || mode === 'KEEP_FIRST_N_ALNUM') {
        const visibleCount = parseBoundedInt(rawConfig.visibleCount, 4, 0, 16, 'visibleCount');
        return { mode, visibleCount, maskCharacter, preserveSeparators };
      }

      if (mode === 'KEEP_RANGES') {
        if (!Array.isArray(rawConfig.visibleRanges) || rawConfig.visibleRanges.length === 0) {
          throw new InvalidInputError(
            'CUSTOM_PATTERN KEEP_RANGES requires a non-empty visibleRanges array.'
          );
        }
        if (rawConfig.visibleRanges.length > 10) {
          throw new InvalidInputError('visibleRanges cannot exceed 10 intervals.');
        }

        const sanitizedRanges = rawConfig.visibleRanges.map((entry) => {
          if (!isPlainRecord(entry)) {
            throw new InvalidInputError('Each visibleRanges entry must be an object.');
          }
          const start = parseBoundedInt(entry.start, -1, 0, 128, 'visibleRanges.start');
          const end = parseBoundedInt(entry.end, -1, 0, 128, 'visibleRanges.end');
          if (end < start) {
            throw new InvalidInputError('visibleRanges.end must be >= visibleRanges.start.');
          }
          return { start, end };
        });

        return {
          mode: 'KEEP_RANGES',
          visibleRanges: sanitizedRanges,
          maskCharacter,
          preserveSeparators,
        };
      }

      throw new InvalidInputError(
        'CUSTOM_PATTERN mode must be KEEP_LAST_N_ALNUM, KEEP_FIRST_N_ALNUM, or KEEP_RANGES.'
      );
    }
  }
}

function isSeparatorChar(ch: string): boolean {
  return ch === '-' || ch === ' ' || ch === '/' || ch === '.';
}

function isAlnumChar(ch: string): boolean {
  return /^[A-Za-z0-9]$/.test(ch);
}

/**
 * Pure deterministic masking transformation. Never modifies inputs and never logs raw PII.
 * Distinguishes null/undefined, empty string "", numeric inputs (including 0), and Unicode code points.
 */
export function applyMaskingStrategy(
  value: unknown,
  strategy: { type: MaskingStrategyType; config: Record<string, unknown> }
): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const config = validateStrategyConfiguration(strategy.type, strategy.config);

  let rawText: string;
  if (typeof value === 'string') {
    if (value.length === 0) {
      return '';
    }
    rawText = value;
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new InvalidInputError('Cannot mask non-finite numeric input.');
    }
    rawText = String(value);
  } else if (typeof value === 'bigint') {
    rawText = value.toString();
  } else if (typeof value === 'boolean') {
    rawText = value ? 'true' : 'false';
  } else {
    throw new InvalidInputError(
      `Unsupported value type for masking: ${typeof value}.`
    );
  }

  const chars = Array.from(rawText);
  if (chars.length === 0) {
    return '';
  }

  switch (strategy.type) {
    case 'FULL_MASK': {
      const maskChar = String(config.maskCharacter);
      const preserveLength = config.preserveLength === true;
      if (preserveLength) {
        return maskChar.repeat(chars.length);
      }
      return maskChar.repeat(Number(config.fixedMaskLength ?? 8));
    }

    case 'PARTIAL_MASK': {
      const prefix = Number(config.visiblePrefix);
      const suffix = Number(config.visibleSuffix);
      const maskChar = String(config.maskCharacter);

      if (chars.length <= prefix + suffix) {
        return maskChar.repeat(chars.length);
      }

      const head = chars.slice(0, prefix).join('');
      const middle = maskChar.repeat(chars.length - prefix - suffix);
      const tail = suffix > 0 ? chars.slice(chars.length - suffix).join('') : '';
      return `${head}${middle}${tail}`;
    }

    case 'LAST4': {
      const maskChar = String(config.maskCharacter);
      if (chars.length <= 4) {
        return maskChar.repeat(chars.length);
      }
      return `${maskChar.repeat(chars.length - 4)}${chars.slice(chars.length - 4).join('')}`;
    }

    case 'FIRST4': {
      const maskChar = String(config.maskCharacter);
      if (chars.length <= 4) {
        return maskChar.repeat(chars.length);
      }
      return `${chars.slice(0, 4).join('')}${maskChar.repeat(chars.length - 4)}`;
    }

    case 'EMAIL_MASK': {
      const maskChar = String(config.maskCharacter);
      const maskCount = Number(config.maskCount);
      const atIdx = rawText.indexOf('@');

      if (atIdx <= 0 || atIdx === rawText.length - 1) {
        // Not a standard local@domain string -> mask fail-safe without leaking value
        return chars.length <= 1
          ? maskChar
          : `${chars[0]}${maskChar.repeat(Math.max(1, chars.length - 1))}`;
      }

      const localChars = Array.from(rawText.slice(0, atIdx));
      const domain = rawText.slice(atIdx + 1);
      const visibleHead = localChars.length > 0 ? localChars[0] : '';
      return `${visibleHead}${maskChar.repeat(maskCount)}@${domain}`;
    }

    case 'CUSTOM_PATTERN': {
      const maskChar = String(config.maskCharacter);
      const preserveSeparators = config.preserveSeparators === true;
      const mode = String(config.mode);

      if (mode === 'KEEP_RANGES') {
        const ranges = config.visibleRanges as Array<{ start: number; end: number }>;
        return chars
          .map((ch, idx) => {
            if (preserveSeparators && isSeparatorChar(ch)) {
              return ch;
            }
            const visible = ranges.some((r) => idx >= r.start && idx <= r.end);
            return visible ? ch : maskChar;
          })
          .join('');
      }

      const visibleCount = Number(config.visibleCount);
      const alnumIndices: number[] = [];
      for (let i = 0; i < chars.length; i += 1) {
        if (isAlnumChar(chars[i]) || !(preserveSeparators && isSeparatorChar(chars[i]))) {
          alnumIndices.push(i);
        }
      }

      if (alnumIndices.length <= visibleCount) {
        return chars
          .map((ch) => (preserveSeparators && isSeparatorChar(ch) ? ch : maskChar))
          .join('');
      }

      const visibleSet = new Set<number>(
        mode === 'KEEP_LAST_N_ALNUM'
          ? alnumIndices.slice(alnumIndices.length - visibleCount)
          : alnumIndices.slice(0, visibleCount)
      );

      return chars
        .map((ch, idx) => {
          if (preserveSeparators && isSeparatorChar(ch)) {
            return ch;
          }
          return visibleSet.has(idx) ? ch : maskChar;
        })
        .join('');
    }
  }
}
