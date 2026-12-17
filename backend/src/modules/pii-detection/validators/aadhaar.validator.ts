import { ValidatorOutcome } from '../pii-detection.types';

// Standard Verhoeff dihedral multiplication table d(j, k)
const VERHOEFF_D: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

// Standard Verhoeff permutation table p(pos mod 8, num)
const VERHOEFF_P: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

const AADHAAR_FORMAT_REGEX = /^[2-9][0-9]{11}$/;
const REPEATED_DIGIT_REGEX = /^(\d)\1{11}$/;

export function validateAadhaarVerhoeff(rawInput: string): ValidatorOutcome {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0 || trimmed.length > 24) {
    return { isValid: false, reasonCode: 'AADHAAR_INVALID_LENGTH' };
  }

  if (!/^[\d\s-]+$/.test(trimmed)) {
    return { isValid: false, reasonCode: 'AADHAAR_UNEXPECTED_CHARS' };
  }

  const digits = trimmed.replace(/[\s-]/g, '');
  if (!AADHAAR_FORMAT_REGEX.test(digits)) {
    return { isValid: false, reasonCode: 'AADHAAR_FORMAT_MISMATCH' };
  }

  if (REPEATED_DIGIT_REGEX.test(digits)) {
    return { isValid: false, reasonCode: 'AADHAAR_REPEATED_DIGITS' };
  }

  let checksum = 0;
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[digits.length - 1 - i]);
    checksum = VERHOEFF_D[checksum][VERHOEFF_P[i % 8][digit]];
  }

  if (checksum !== 0) {
    return { isValid: false, reasonCode: 'AADHAAR_VERHOEFF_FAILED' };
  }

  return { isValid: true, reasonCode: 'AADHAAR_VERHOEFF_VALID' };
}
