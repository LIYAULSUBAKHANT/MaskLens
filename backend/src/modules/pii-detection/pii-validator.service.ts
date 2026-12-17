import { CandidatePiiType, ValidatorOutcome } from './pii-detection.types';
import { validateAadhaarVerhoeff } from './validators/aadhaar.validator';
import { validateCardLuhn } from './validators/card.validator';
import { validateDate } from './validators/date.validator';
import { validateEmail } from './validators/email.validator';
import { validateIFSC } from './validators/ifsc.validator';
import { validatePAN } from './validators/pan.validator';
import { validateIndianPhone } from './validators/phone.validator';
import {
  validateAddress,
  validateBankAccountNumber,
  validateIdentifierValue,
  validatePersonName,
} from './validators/text.validator';

export function validatePiiCandidateValue(
  type: CandidatePiiType,
  rawValue: string
): ValidatorOutcome {
  if (rawValue.length > 512) {
    return { isValid: false, reasonCode: 'VALUE_EXCEEDS_MAX_INSPECTION_LENGTH' };
  }

  try {
    switch (type) {
      case 'EMAIL':
        return validateEmail(rawValue);
      case 'PHONE':
        return validateIndianPhone(rawValue);
      case 'PAN':
        return validatePAN(rawValue);
      case 'AADHAAR':
        return validateAadhaarVerhoeff(rawValue);
      case 'CARD_NUMBER':
        return validateCardLuhn(rawValue);
      case 'IFSC':
        return validateIFSC(rawValue);
      case 'DATE_OF_BIRTH':
        return validateDate(rawValue);
      case 'PERSON_NAME':
        return validatePersonName(rawValue);
      case 'ADDRESS':
        return validateAddress(rawValue);
      case 'BANK_ACCOUNT_NUMBER':
        return validateBankAccountNumber(rawValue);
      case 'CUSTOMER_IDENTIFIER':
      case 'ACCOUNT_IDENTIFIER':
        return validateIdentifierValue(rawValue);
    }
  } catch {
    return { isValid: false, reasonCode: 'VALIDATOR_EXCEPTION' };
  }
}
