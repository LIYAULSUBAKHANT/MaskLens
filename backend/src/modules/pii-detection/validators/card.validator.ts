import { ValidatorOutcome } from '../pii-detection.types';

const CARD_DIGITS_REGEX = /^[0-9]{13,19}$/;
const ALL_SAME_DIGIT_REGEX = /^(\d)\1+$/;

export function validateCardLuhn(rawInput: string): ValidatorOutcome {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0 || trimmed.length > 32) {
    return { isValid: false, reasonCode: 'CARD_INVALID_LENGTH' };
  }

  if (!/^[\d\s-]+$/.test(trimmed)) {
    return { isValid: false, reasonCode: 'CARD_UNEXPECTED_CHARS' };
  }

  const digits = trimmed.replace(/[\s-]/g, '');
  if (!CARD_DIGITS_REGEX.test(digits)) {
    return { isValid: false, reasonCode: 'CARD_FORMAT_MISMATCH' };
  }

  if (ALL_SAME_DIGIT_REGEX.test(digits)) {
    return { isValid: false, reasonCode: 'CARD_REPEATED_DIGITS' };
  }

  let sum = 0;
  let shouldDouble = false;

  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }

  if (sum % 10 !== 0) {
    return { isValid: false, reasonCode: 'CARD_LUHN_FAILED' };
  }

  return { isValid: true, reasonCode: 'CARD_LUHN_VALID' };
}
