import { ValidatorOutcome } from '../pii-detection.types';

const PAN_FORMAT_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export function validatePAN(rawInput: string): ValidatorOutcome {
  const normalized = rawInput.trim().toUpperCase();
  if (normalized.length !== 10) {
    return { isValid: false, reasonCode: 'PAN_INVALID_LENGTH' };
  }

  if (!PAN_FORMAT_REGEX.test(normalized)) {
    return { isValid: false, reasonCode: 'PAN_FORMAT_MISMATCH' };
  }

  if (/^([A-Z])\1{4}/.test(normalized)) {
    return { isValid: false, reasonCode: 'PAN_REPEATED_PREFIX' };
  }

  return { isValid: true, reasonCode: 'PAN_VALID' };
}
