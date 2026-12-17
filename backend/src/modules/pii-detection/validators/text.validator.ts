import { ValidatorOutcome } from '../pii-detection.types';

const STATUS_WORDS = new Set([
  'ACTIVE',
  'INACTIVE',
  'CLOSED',
  'OPEN',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'VERIFIED',
  'SAVINGS',
  'CURRENT',
  'MALE',
  'FEMALE',
  'OTHER',
  'TRUE',
  'FALSE',
  'YES',
  'NO',
  'NA',
  'NULL',
]);

export function validatePersonName(rawInput: string): ValidatorOutcome {
  const trimmed = rawInput.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    return { isValid: false, reasonCode: 'NAME_INVALID_LENGTH' };
  }

  if (STATUS_WORDS.has(trimmed.toUpperCase())) {
    return { isValid: false, reasonCode: 'NAME_STATUS_LITERAL' };
  }

  if (/\d/.test(trimmed) || /[@#$%^*_=+<>\\|{}\[\]]/.test(trimmed)) {
    return { isValid: false, reasonCode: 'NAME_NON_NAME_CHARS' };
  }

  if (!/^[\p{L}\s.'-]+$/u.test(trimmed)) {
    return { isValid: false, reasonCode: 'NAME_FORMAT_MISMATCH' };
  }

  const letterCount = (trimmed.match(/\p{L}/gu) ?? []).length;
  if (letterCount < 2) {
    return { isValid: false, reasonCode: 'NAME_INSUFFICIENT_LETTERS' };
  }

  return { isValid: true, reasonCode: 'NAME_HEURISTIC_VALID' };
}

export function validateAddress(rawInput: string): ValidatorOutcome {
  const trimmed = rawInput.trim();
  if (trimmed.length < 5 || trimmed.length > 300) {
    return { isValid: false, reasonCode: 'ADDRESS_INVALID_LENGTH' };
  }

  if (/^\d+$/.test(trimmed)) {
    return { isValid: false, reasonCode: 'ADDRESS_PURELY_NUMERIC' };
  }

  const hasLetters = /\p{L}{2,}/u.test(trimmed);
  const tokens = trimmed.split(/[\s,/-]+/).filter((t) => t.length > 0);
  if (!hasLetters || tokens.length < 2) {
    return { isValid: false, reasonCode: 'ADDRESS_INSUFFICIENT_TOKENS' };
  }

  return { isValid: true, reasonCode: 'ADDRESS_HEURISTIC_VALID' };
}

export function validateBankAccountNumber(rawInput: string): ValidatorOutcome {
  const trimmed = rawInput.trim().replace(/[\s-]/g, '');
  if (!/^[A-Za-z0-9]{8,20}$/.test(trimmed) || !/\d{6,}/.test(trimmed)) {
    return { isValid: false, reasonCode: 'ACCOUNT_NO_FORMAT_MISMATCH' };
  }

  return { isValid: true, reasonCode: 'ACCOUNT_NO_VALID' };
}

export function validateIdentifierValue(rawInput: string): ValidatorOutcome {
  const trimmed = rawInput.trim();
  if (trimmed.length < 3 || trimmed.length > 64) {
    return { isValid: false, reasonCode: 'IDENTIFIER_INVALID_LENGTH' };
  }

  if (!/^[A-Za-z0-9_.:-]+$/.test(trimmed)) {
    return { isValid: false, reasonCode: 'IDENTIFIER_FORMAT_MISMATCH' };
  }

  return { isValid: true, reasonCode: 'IDENTIFIER_VALID' };
}
