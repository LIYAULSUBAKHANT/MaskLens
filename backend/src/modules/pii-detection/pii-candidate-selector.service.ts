import {
  CandidatePiiType,
  CandidateSelectionResult,
  CandidateSignal,
  ColumnSchemaContext,
  NameSignalStrength,
} from './pii-detection.types';

interface NameRule {
  candidateType: CandidatePiiType;
  strongTokens: RegExp[];
  moderateTokens: RegExp[];
  compatibleTypes: RegExp;
  preferredTables: RegExp;
}

const STRING_TYPE_REGEX = /(char|text|clob|varchar|nvarchar|string)/i;
const DATE_OR_STRING_TYPE_REGEX = /(date|time|char|text|varchar)/i;
const NUMERIC_OR_STRING_TYPE_REGEX = /(int|num|dec|char|text|varchar)/i;

const CANDIDATE_RULES: readonly NameRule[] = [
  {
    candidateType: 'EMAIL',
    strongTokens: [/\bemail\b/, /\bemailid\b/, /\be_mail\b/, /\bmail_id\b/],
    moderateTokens: [/mail/],
    compatibleTypes: STRING_TYPE_REGEX,
    preferredTables: /(customer|branch|user|contact|kyc)/i,
  },
  {
    candidateType: 'PHONE',
    strongTokens: [/\bphone\b/, /\bmobile\b/, /\bmob\b/, /\bcontact_no\b/, /\btel\b/],
    moderateTokens: [/mob/, /phone/, /contact/],
    compatibleTypes: NUMERIC_OR_STRING_TYPE_REGEX,
    preferredTables: /(customer|international|branch|contact)/i,
  },
  {
    candidateType: 'AADHAAR',
    strongTokens: [/\baadhaar\b/, /\baadhar\b/, /\buidai\b/],
    moderateTokens: [/aadha/],
    compatibleTypes: NUMERIC_OR_STRING_TYPE_REGEX,
    preferredTables: /(kyc|customer|applicant|guarantor)/i,
  },
  {
    candidateType: 'PAN',
    strongTokens: [/\bpan_no\b/, /\bpan_num\b/, /\bpan_number\b/, /^pan$/],
    moderateTokens: [/\bpan\b/],
    compatibleTypes: STRING_TYPE_REGEX,
    preferredTables: /(kyc|customer|loan|applicant|tax)/i,
  },
  {
    candidateType: 'CARD_NUMBER',
    strongTokens: [/\bcard_no\b/, /\bcard_num\b/, /\bcard_number\b/, /\bcard_pan\b/],
    moderateTokens: [/(debit|credit)_card/],
    compatibleTypes: NUMERIC_OR_STRING_TYPE_REGEX,
    preferredTables: /(card|payment|account)/i,
  },
  {
    candidateType: 'BANK_ACCOUNT_NUMBER',
    strongTokens: [/\baccount_no\b/, /\bacct_no\b/, /\baccount_number\b/, /\bbank_account\b/],
    moderateTokens: [/\baccount_num\b/],
    compatibleTypes: NUMERIC_OR_STRING_TYPE_REGEX,
    preferredTables: /(account|transaction|card|loan)/i,
  },
  {
    candidateType: 'IFSC',
    strongTokens: [/\bifsc\b/, /\bifsc_code\b/],
    moderateTokens: [/ifsc/],
    compatibleTypes: STRING_TYPE_REGEX,
    preferredTables: /(branch|account|bank)/i,
  },
  {
    candidateType: 'DATE_OF_BIRTH',
    strongTokens: [/\bdob\b/, /\bdate_of_birth\b/, /\bbirth_date\b/, /\bbirthdate\b/, /\bdob_dt\b/],
    moderateTokens: [/birth/],
    compatibleTypes: DATE_OR_STRING_TYPE_REGEX,
    preferredTables: /(customer|kyc|applicant|person)/i,
  },
  {
    candidateType: 'ADDRESS',
    strongTokens: [
      /(^|_)address($|_)/,
      /(^|_)residential_address($|_)/,
      /(^|_)addr_line\d*($|_)/,
      /(^|_)us_addr($|_)/,
      /(^|_)addr($|_)/,
    ],
    moderateTokens: [/(^|_)addr/, /(^|_)street/, /(^|_)locality/],
    compatibleTypes: STRING_TYPE_REGEX,
    preferredTables: /(customer|international|branch|kyc|applicant)/i,
  },
  {
    candidateType: 'PERSON_NAME',
    strongTokens: [
      /\bfull_name\b/,
      /\bfirst_name\b/,
      /\blast_name\b/,
      /\bcust_nm\b/,
      /\bcustomer_name\b/,
      /\bpita_nm\b/,
      /\bfather_name\b/,
      /\bnominee_nm\b/,
      /\bname_on_card\b/,
      /\bapplicant_name\b/,
    ],
    moderateTokens: [/_nm$/, /\bemployer_nm\b/, /^person_name$/],
    compatibleTypes: STRING_TYPE_REGEX,
    preferredTables: /(customer|account|card|loan|kyc)/i,
  },
  {
    candidateType: 'CUSTOMER_IDENTIFIER',
    strongTokens: [/\bcustomer_id\b/, /\bcust_id\b/],
    moderateTokens: [/\bcust_ref\b/, /\bcustomer_ref\b/],
    compatibleTypes: NUMERIC_OR_STRING_TYPE_REGEX,
    preferredTables: /(customer|account|card|kyc|loan|support|international)/i,
  },
  {
    candidateType: 'ACCOUNT_IDENTIFIER',
    strongTokens: [/\blinked_acct\b/, /\baccount_id\b/, /\bacct_id\b/, /\bacct_ref\b/],
    moderateTokens: [/\bcard_ref\b/],
    compatibleTypes: NUMERIC_OR_STRING_TYPE_REGEX,
    preferredTables: /(card|account|transaction)/i,
  },
];

const GENERIC_PLACEHOLDER_NAME_REGEX =
  /^(col_\d+|field_\d+|attr_\w+|extra_\w+|misc_\w+|kyc_meta|meta_\w+)$/i;

const GENERIC_PROBE_TYPES: readonly CandidatePiiType[] = [
  'EMAIL',
  'PAN',
  'AADHAAR',
  'CARD_NUMBER',
  'IFSC',
  'PHONE',
];

export function normalizeColumnName(columnName: string): string {
  const snake = columnName.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_');
  let start = 0;
  let end = snake.length;
  while (start < end && snake.charCodeAt(start) === 95) start += 1;
  while (end > start && snake.charCodeAt(end - 1) === 95) end -= 1;
  return snake.slice(start, end).toLowerCase();
}

function evaluateNameSignal(normalizedName: string, rule: NameRule): NameSignalStrength {
  // Check exact normalized name and underscore-separated tokens
  const spaced = ` ${normalizedName} `;
  for (const rx of rule.strongTokens) {
    if (rx.test(normalizedName) || rx.test(spaced)) {
      return 'STRONG';
    }
  }
  for (const rx of rule.moderateTokens) {
    if (rx.test(normalizedName)) {
      return 'MODERATE';
    }
  }
  return 'NONE';
}

export function selectPiiCandidatesForColumns(
  columns: readonly ColumnSchemaContext[]
): CandidateSelectionResult[] {
  const results: CandidateSelectionResult[] = [];

  for (const col of columns) {
    const normalized = normalizeColumnName(col.columnName);
    const candidates: CandidateSignal[] = [];

    for (const rule of CANDIDATE_RULES) {
      if (
        rule.candidateType === 'ADDRESS' &&
        (normalized.includes('email') || normalized.includes('ip_addr'))
      ) {
        continue;
      }
      const strength = evaluateNameSignal(normalized, rule);
      if (strength === 'NONE') {
        continue;
      }

      const compatibleDeclaredType = rule.compatibleTypes.test(col.declaredType || '');
      const relevantSchemaContext =
        rule.preferredTables.test(col.tableName) || col.isForeignKey || col.primaryKeyPosition > 0;

      candidates.push({
        candidateType: rule.candidateType,
        nameSignalStrength: strength,
        compatibleDeclaredType,
        relevantSchemaContext,
        isGenericProbe: false,
        reason: `${strength} column-name signal on normalized identifier "${normalized}"`,
      });
    }

    // If no explicit column-name rule matched, check if column is a generic/placeholder text column
    if (
      candidates.length === 0 &&
      GENERIC_PLACEHOLDER_NAME_REGEX.test(normalized) &&
      STRING_TYPE_REGEX.test(col.declaredType || '')
    ) {
      for (const probeType of GENERIC_PROBE_TYPES) {
        candidates.push({
          candidateType: probeType,
          nameSignalStrength: 'NONE',
          compatibleDeclaredType: true,
          relevantSchemaContext: false,
          isGenericProbe: true,
          reason: `Generic string column "${normalized}" probed for structural PII patterns`,
        });
      }
    }

    if (candidates.length > 0) {
      results.push({ column: col, candidates });
    }
  }

  return results;
}
