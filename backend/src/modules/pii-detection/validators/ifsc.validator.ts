import { ValidatorOutcome } from '../pii-detection.types';

const IFSC_FORMAT_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export function validateIFSC(rawInput: string): ValidatorOutcome {
  const normalized = rawInput.trim().toUpperCase();
  if (normalized.length !== 11) {
    return { isValid: false, reasonCode: 'IFSC_INVALID_LENGTH' };
  }

  if (!IFSC_FORMAT_REGEX.test(normalized)) {
    return { isValid: false, reasonCode: 'IFSC_FORMAT_MISMATCH' };
  }

  return { isValid: true, reasonCode: 'IFSC_VALID' };
}
