import { ValidatorOutcome } from '../pii-detection.types';

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/;
const DMY_DATE_REGEX = /^(\d{2})[/-](\d{2})[/-](\d{4})$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function validateDate(rawInput: string): ValidatorOutcome {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0 || trimmed.length > 40) {
    return { isValid: false, reasonCode: 'DATE_INVALID_LENGTH' };
  }

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = trimmed.match(ISO_DATE_REGEX);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const dmyMatch = trimmed.match(DMY_DATE_REGEX);
    if (!dmyMatch) {
      return { isValid: false, reasonCode: 'DATE_FORMAT_MISMATCH' };
    }
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
  }

  if (!isValidCalendarDate(year, month, day)) {
    return { isValid: false, reasonCode: 'DATE_INVALID_CALENDAR' };
  }

  const currentYear = new Date().getUTCFullYear();
  if (year < 1900 || year > currentYear) {
    return { isValid: false, reasonCode: 'DATE_OUT_OF_DOB_RANGE' };
  }

  return { isValid: true, reasonCode: 'DATE_VALID' };
}
