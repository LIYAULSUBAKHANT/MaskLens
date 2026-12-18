import { CandidatePiiType } from './pii-detection.types';

const REGEX_BY_TYPE: Record<CandidatePiiType, RegExp> = {
  EMAIL: /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/,
  PHONE: /^[+\d][\d\s().-]{7,24}$/,
  PAN: /^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/,
  AADHAAR: /^[2-9][0-9]{11}$/,
  CARD_NUMBER: /^[0-9]{13,19}$/,
  IFSC: /^[A-Za-z]{4}0[A-Za-z0-9]{6}$/,
  DATE_OF_BIRTH: /^(?:\d{4}-\d{2}-\d{2}(?:[T\s].*)?|\d{2}[/-]\d{2}[/-]\d{4})$/,
  PERSON_NAME: /^[\p{L}\s.'-]{2,120}$/u,
  ADDRESS: /^[\p{L}\d\s.,#'/()-]{5,300}$/u,
  BANK_ACCOUNT_NUMBER: /^[A-Za-z0-9]{8,20}$/,
  CUSTOMER_IDENTIFIER: /^[A-Za-z0-9_.:-]{3,64}$/,
  ACCOUNT_IDENTIFIER: /^[A-Za-z0-9_.:-]{3,64}$/,
};

const COMPACT_TYPES = new Set<CandidatePiiType>(['AADHAAR', 'CARD_NUMBER', 'BANK_ACCOUNT_NUMBER']);

export function matchesPiiRegex(type: CandidatePiiType, rawValue: string): boolean {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0 || trimmed.length > 512) {
    return false;
  }

  const normalized = COMPACT_TYPES.has(type) ? trimmed.replace(/[\s-]/g, '') : trimmed;

  return REGEX_BY_TYPE[type].test(normalized);
}
