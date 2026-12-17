import { ValidatorOutcome } from '../pii-detection.types';

const ALL_SAME_DIGIT_REGEX = /^(\d)\1+$/;
const INDIAN_MOBILE_10_REGEX = /^[6-9]\d{9}$/;
const INTL_E164_REGEX = /^\+[1-9]\d{7,14}$/;

export function validateIndianPhone(rawInput: string): ValidatorOutcome {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0 || trimmed.length > 32) {
    return { isValid: false, reasonCode: 'PHONE_INVALID_LENGTH' };
  }

  // Reject characters that do not belong in formatted phone strings
  if (!/^[+\d\s().-]+$/.test(trimmed)) {
    return { isValid: false, reasonCode: 'PHONE_UNEXPECTED_CHARS' };
  }

  const compact = trimmed.replace(/[\s().-]/g, '');

  // Indian mobile formats: +91XXXXXXXXXX, 91XXXXXXXXXX, 0XXXXXXXXXX, XXXXXXXXXX
  let indianCandidate = compact;
  if (indianCandidate.startsWith('+91')) {
    indianCandidate = indianCandidate.slice(3);
  } else if (indianCandidate.startsWith('91') && indianCandidate.length === 12) {
    indianCandidate = indianCandidate.slice(2);
  } else if (indianCandidate.startsWith('0') && indianCandidate.length === 11) {
    indianCandidate = indianCandidate.slice(1);
  }

  if (INDIAN_MOBILE_10_REGEX.test(indianCandidate) && !ALL_SAME_DIGIT_REGEX.test(indianCandidate)) {
    return { isValid: true, reasonCode: 'PHONE_IN_MOBILE_VALID' };
  }

  // Also allow valid explicit international E.164 numbers (e.g. +1-555-...)
  if (compact.startsWith('+') && INTL_E164_REGEX.test(compact)) {
    const digitsOnly = compact.slice(1);
    if (!ALL_SAME_DIGIT_REGEX.test(digitsOnly)) {
      return { isValid: true, reasonCode: 'PHONE_INTL_E164_VALID' };
    }
  }

  return { isValid: false, reasonCode: 'PHONE_FORMAT_MISMATCH' };
}
