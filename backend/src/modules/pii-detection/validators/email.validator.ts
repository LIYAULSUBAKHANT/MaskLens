import { ValidatorOutcome } from '../pii-detection.types';

const EMAIL_PATTERN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function validateEmail(rawInput: string): ValidatorOutcome {
  const normalized = rawInput.trim();
  if (normalized.length === 0 || normalized.length > 254) {
    return { isValid: false, reasonCode: 'EMAIL_INVALID_LENGTH' };
  }

  if (!EMAIL_PATTERN.test(normalized)) {
    return { isValid: false, reasonCode: 'EMAIL_FORMAT_MISMATCH' };
  }

  const atIndex = normalized.indexOf('@');
  const localPart = normalized.slice(0, atIndex);
  const domainPart = normalized.slice(atIndex + 1);

  if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return { isValid: false, reasonCode: 'EMAIL_INVALID_LOCAL_PART' };
  }

  const labels = domainPart.split('.');
  const tld = labels[labels.length - 1] ?? '';
  if (tld.length < 2 || /^\d+$/.test(tld)) {
    return { isValid: false, reasonCode: 'EMAIL_INVALID_TLD' };
  }

  return { isValid: true, reasonCode: 'EMAIL_VALID' };
}
