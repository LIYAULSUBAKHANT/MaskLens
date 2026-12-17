export const MATRIX_ROLES = [
  { id: 'teller', label: 'Teller' },
  { id: 'cso', label: 'CSO' },
  { id: 'branch_manager', label: 'Branch Manager' },
  { id: 'data_analyst', label: 'Data Analyst' },
  { id: 'auditor', label: 'Auditor' },
  { id: 'dba', label: 'DBA' },
  { id: 'security_admin', label: 'Security Admin' },
];

export const DATA_TYPE_SAMPLES = {
  Name: {
    raw: 'Rajeshwari Subramanian',
    Full: 'Rajeshwari Subramanian',
    Partial: 'R******** S***********',
    Hashed: 'sha256:8f2e…91c4',
    Redacted: '••••••••',
    example: 'First initial + masked surname or full',
  },
  Email: {
    raw: 'raj.kumar@fnbmail.in',
    Full: 'raj.kumar@fnbmail.in',
    Partial: 'r***@fnbmail.in',
    Hashed: 'sha256:4a91…e20b',
    Redacted: '••••••••',
    example: 'r***@fnbmail.in',
  },
  Phone: {
    raw: '+91 98402 74821',
    Full: '+91 98402 74821',
    Partial: '+91 ••••• •4821',
    Hashed: 'sha256:c412…77d1',
    Redacted: '••••••••',
    example: '+91 ••••• •4821',
  },
  Address: {
    raw: '42 Cathedral Rd, Chennai 600086',
    Full: '42 Cathedral Rd, Chennai 600086',
    Partial: 'Chennai · 600086',
    Hashed: 'sha256:3b88…12aa',
    Redacted: '••••••••',
    example: 'City & PIN only',
  },
  'Date of birth': {
    raw: '1986-04-19',
    Full: '1986-04-19',
    Partial: '1986-••-••',
    Hashed: 'sha256:7d19…55fe',
    Redacted: '••••••••',
    example: 'Year or age band only',
  },
  Aadhaar: {
    raw: '4821 9034 9012',
    Full: '4821 9034 9012',
    Partial: 'XXXX-XXXX-9012',
    Hashed: 'sha256:9b40…3e7c',
    Redacted: '••••••••',
    example: 'XXXX-XXXX-9012',
  },
  PAN: {
    raw: 'ABCDE1234F',
    Full: 'ABCDE1234F',
    Partial: 'XXXXX1234F',
    Hashed: 'sha256:1e90…a8f2',
    Redacted: '••••••••',
    example: 'XXXXX1234F',
  },
  'Card number': {
    raw: '4532 8910 3421 4412',
    Full: '4532 8910 3421 4412',
    Partial: 'XXXX-XXXX-XXXX-4412',
    Hashed: 'sha256:6c01…d92e',
    Redacted: '••••••••',
    example: 'XXXX-XXXX-XXXX-4412',
  },
};

export const INITIAL_POLICY_MATRIX = [
  {
    dataType: 'Name',
    rules: {
      teller: 'Full',
      cso: 'Full',
      branch_manager: 'Full',
      data_analyst: 'Hashed',
      auditor: 'Partial',
      dba: 'Redacted',
      security_admin: 'Partial',
    },
  },
  {
    dataType: 'Email',
    rules: {
      teller: 'Partial',
      cso: 'Partial',
      branch_manager: 'Partial',
      data_analyst: 'Hashed',
      auditor: 'Redacted',
      dba: 'Redacted',
      security_admin: 'Partial',
    },
  },
  {
    dataType: 'Phone',
    rules: {
      teller: 'Partial',
      cso: 'Partial',
      branch_manager: 'Partial',
      data_analyst: 'Redacted',
      auditor: 'Redacted',
      dba: 'Redacted',
      security_admin: 'Partial',
    },
  },
  {
    dataType: 'Address',
    rules: {
      teller: 'Partial',
      cso: 'Partial',
      branch_manager: 'Partial',
      data_analyst: 'Partial',
      auditor: 'Redacted',
      dba: 'Redacted',
      security_admin: 'Redacted',
    },
  },
  {
    dataType: 'Date of birth',
    rules: {
      teller: 'Partial',
      cso: 'Partial',
      branch_manager: 'Partial',
      data_analyst: 'Partial',
      auditor: 'Redacted',
      dba: 'Redacted',
      security_admin: 'Redacted',
    },
  },
  {
    dataType: 'Aadhaar',
    rules: {
      teller: 'Partial',
      cso: 'Redacted',
      branch_manager: 'Redacted',
      data_analyst: 'Hashed',
      auditor: 'Redacted',
      dba: 'Redacted',
      security_admin: 'Redacted',
    },
  },
  {
    dataType: 'PAN',
    rules: {
      teller: 'Partial',
      cso: 'Partial',
      branch_manager: 'Redacted',
      data_analyst: 'Hashed',
      auditor: 'Redacted',
      dba: 'Redacted',
      security_admin: 'Redacted',
    },
  },
  {
    dataType: 'Card number',
    rules: {
      teller: 'Partial',
      cso: 'Redacted',
      branch_manager: 'Redacted',
      data_analyst: 'Redacted',
      auditor: 'Redacted',
      dba: 'Redacted',
      security_admin: 'Redacted',
    },
  },
];

export const INITIAL_CUSTOM_POLICIES = [
  {
    id: 'pol-teller-aadhaar',
    name: 'Teller · Aadhaar',
    roleId: 'teller',
    roleLabel: 'Teller',
    dataType: 'Aadhaar',
    mode: 'Partial',
    pattern: 'Last 4 digits visible (XXXX-XXXX-9012)',
    appliesTo: 'All branches · All databases',
    updatedAt: 'Today 10:18',
    updatedBy: 'Priya Nair',
    columnsCovered: [
      { db: 'Core Banking', table: 'public.customers', column: 'aadhaar_no' },
      { db: 'Loans', table: 'public.guarantors', column: 'guarantor_aadhaar' },
    ],
    history: [
      { when: 'Today 10:18', who: 'Priya Nair', change: 'Confirmed Partial masking (last 4 digits) for Teller' },
      { when: '08 Dec 15:10', who: 'Priya Nair', change: 'Policy created from RBI KYC minimum-exposure baseline' },
    ],
  },
  {
    id: 'pol-analyst-email',
    name: 'Data Analyst · Email',
    roleId: 'data_analyst',
    roleLabel: 'Data Analyst',
    dataType: 'Email',
    mode: 'Hashed',
    pattern: 'Deterministic SHA-256 join token',
    appliesTo: 'Approved analytical datasets',
    updatedAt: 'Yesterday 16:40',
    updatedBy: 'Priya Nair',
    columnsCovered: [
      { db: 'Core Banking', table: 'public.customers', column: 'email' },
      { db: 'Loans', table: 'public.loan_applications', column: 'co_applicant_email' },
    ],
    history: [
      { when: 'Yesterday 16:40', who: 'Priya Nair', change: 'Set mode to Hashed for cohort deduplication' },
    ],
  },
];

export const IMMUTABLE_SYSTEM_RULES = [
  'Unclassified columns are automatically Redacted for all roles until reviewed.',
  'DBA & IT Administrators never see sample customer data in MaskLens.',
  'Write statements (UPDATE, DELETE, DROP, INSERT) are blocked in Query Workspace.',
  'Every query and temporary access approval is written to the immutable audit log.',
];

