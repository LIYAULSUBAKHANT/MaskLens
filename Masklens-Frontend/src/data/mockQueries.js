export const APPROVED_DATASETS = [
  {
    id: 'ds-customer-analytics',
    name: 'customer_analytics',
    schema: 'reporting',
    sourceDb: 'Core Banking',
    rows: '148,920',
    updated: 'Today 06:00',
    description: 'Clean cohort view of active retail banking customers for retention & product analysis.',
    columns: [
      { name: 'customer_ref', type: 'varchar(32)', access: 'Hashed', note: 'Stable join token (SHA-256)' },
      { name: 'branch_code', type: 'varchar(12)', access: 'Visible', note: 'Branch identifier' },
      { name: 'city', type: 'varchar(60)', access: 'Visible', note: 'City name only (street masked)' },
      { name: 'age_band', type: 'varchar(16)', access: 'Partial', note: 'Age band (exact DOB hidden)' },
      { name: 'account_tier', type: 'varchar(20)', access: 'Visible', note: 'Savings / Salary / Wealth' },
      { name: 'monthly_txn_count', type: 'integer', access: 'Visible', note: 'Last 30 days' },
      { name: 'avg_balance_band', type: 'varchar(24)', access: 'Partial', note: 'Balance bracket' },
      { name: 'aadhaar_no', type: 'varchar(14)', access: 'Blocked', note: 'Requires temporary approval' },
    ],
    sampleRows: [
      { customer_ref: 'ref_98a1c4f0', branch_code: 'CHN001', city: 'Chennai', age_band: '35-44', account_tier: 'Salary', monthly_txn_count: 28, avg_balance_band: '1L - 5L' },
      { customer_ref: 'ref_31d7b822', branch_code: 'CHN001', city: 'Chennai', age_band: '25-34', account_tier: 'Savings', monthly_txn_count: 14, avg_balance_band: '25K - 1L' },
      { customer_ref: 'ref_77e02a19', branch_code: 'BLR004', city: 'Bengaluru', age_band: '45-54', account_tier: 'Wealth', monthly_txn_count: 43, avg_balance_band: '5L+' },
      { customer_ref: 'ref_52f91d03', branch_code: 'MUM002', city: 'Mumbai', age_band: '25-34', account_tier: 'Salary', monthly_txn_count: 19, avg_balance_band: '1L - 5L' },
      { customer_ref: 'ref_10c48e7b', branch_code: 'CHN001', city: 'Chennai', age_band: '55+', account_tier: 'Savings', monthly_txn_count: 9, avg_balance_band: '25K - 1L' },
    ],
  },
  {
    id: 'ds-loan-applications',
    name: 'loan_applications_masked',
    schema: 'reporting',
    sourceDb: 'Loans',
    rows: '64,120',
    updated: 'Today 05:30',
    description: 'Approved retail loan pipeline dataset with applicant PAN and contact values masked.',
    columns: [
      { name: 'application_id', type: 'varchar(18)', access: 'Visible', note: 'Application reference' },
      { name: 'applicant_ref', type: 'varchar(32)', access: 'Hashed', note: 'Hashed applicant key' },
      { name: 'loan_type', type: 'varchar(24)', access: 'Visible', note: 'Home / Auto / Personal' },
      { name: 'amount_band', type: 'varchar(24)', access: 'Partial', note: 'Sanction bracket' },
      { name: 'status', type: 'varchar(20)', access: 'Visible', note: 'Approved / In review' },
    ],
    sampleRows: [
      { application_id: 'LN-89210', applicant_ref: 'ref_49c1a0', loan_type: 'Home Loan', amount_band: '25L - 50L', status: 'Approved' },
      { application_id: 'LN-89214', applicant_ref: 'ref_83b2d9', loan_type: 'Auto Loan', amount_band: '5L - 10L', status: 'In review' },
      { application_id: 'LN-89219', applicant_ref: 'ref_12f8e4', loan_type: 'Personal', amount_band: '1L - 5L', status: 'Approved' },
    ],
  },
  {
    id: 'ds-branch-txns',
    name: 'branch_daily_summary',
    schema: 'reporting',
    sourceDb: 'Core Banking',
    rows: '18,400',
    updated: 'Today 04:00',
    description: 'Daily aggregated branch volume and digital vs counter transaction metrics.',
    columns: [
      { name: 'branch_code', type: 'varchar(12)', access: 'Visible', note: 'Branch code' },
      { name: 'txn_date', type: 'date', access: 'Visible', note: 'Business date' },
      { name: 'total_txns', type: 'integer', access: 'Visible', note: 'Total settled count' },
      { name: 'digital_share_pct', type: 'numeric', access: 'Visible', note: 'UPI / NetBanking %' },
    ],
    sampleRows: [
      { branch_code: 'CHN001', txn_date: '2026-12-13', total_txns: 14820, digital_share_pct: '84.2%' },
      { branch_code: 'BLR004', txn_date: '2026-12-13', total_txns: 19240, digital_share_pct: '89.1%' },
      { branch_code: 'MUM002', txn_date: '2026-12-13', total_txns: 22105, digital_share_pct: '91.0%' },
    ],
  },
];

export const INITIAL_QUERY_HISTORY = [
  {
    id: 'Q-20481',
    sql: 'SELECT customer_ref, branch_code, age_band, account_tier, monthly_txn_count\nFROM reporting.customer_analytics\nWHERE branch_code = \'CHN001\'\nORDER BY monthly_txn_count DESC\nLIMIT 50;',
    when: 'Today 10:42',
    duration: '148 ms',
    rows: 124,
    status: 'Masked',
    dataset: 'customer_analytics',
  },
  {
    id: 'Q-20476',
    sql: 'SELECT loan_type, amount_band, status\nFROM reporting.loan_applications_masked\nLIMIT 25;',
    when: 'Today 09:51',
    duration: '92 ms',
    rows: 64,
    status: 'Masked',
    dataset: 'loan_applications_masked',
  },
  {
    id: 'Q-20469',
    sql: 'SELECT customer_ref, aadhaar_no FROM reporting.customer_analytics LIMIT 10;',
    when: 'Yesterday 17:15',
    duration: '12 ms',
    rows: 0,
    status: 'Blocked',
    dataset: 'customer_analytics',
    error: 'Column aadhaar_no is not available to Data Analyst',
  },
];

export const SAVED_QUERIES = [
  {
    id: 'sq-1',
    name: 'Chennai Main active salary cohort',
    sql: 'SELECT customer_ref, branch_code, age_band, account_tier, monthly_txn_count\nFROM reporting.customer_analytics\nWHERE branch_code = \'CHN001\'\nLIMIT 50;',
    updated: 'Yesterday',
  },
  {
    id: 'sq-2',
    name: 'Loan applications by band',
    sql: 'SELECT application_id, applicant_ref, loan_type, amount_band, status\nFROM reporting.loan_applications_masked\nLIMIT 20;',
    updated: '3 days ago',
  },
  {
    id: 'sq-3',
    name: 'Branch digital channel split',
    sql: 'SELECT branch_code, txn_date, total_txns, digital_share_pct\nFROM reporting.branch_daily_summary;',
    updated: 'Last week',
  },
];

// Deterministic SQL evaluator for demo mode that preserves exact E3 / E4 / E6 states
export function simulateSqlExecution(rawSql) {
  const sql = (rawSql || '').trim();
  if (!sql) {
    return {
      ok: false,
      errorType: 'syntax',
      title: 'Empty query',
      message: 'Write a SELECT query against an approved dataset before running.',
    };
  }

  // E4: Non-SELECT blocked
  if (/^\s*(UPDATE|DELETE|DROP|INSERT|ALTER|TRUNCATE|CREATE|GRANT)\b/i.test(sql)) {
    const verb = sql.match(/^\s*([A-Za-z]+)/)[1].toUpperCase();
    return {
      ok: false,
      errorType: 'blocked_statement',
      title: 'This statement was blocked',
      message: `${verb} statements are not allowed in Query Workspace. Only read-only SELECT queries on approved datasets can run.`,
      auditNote: 'This blocked attempt has been logged for compliance review.',
    };
  }

  // Must start with SELECT or WITH
  if (!/^\s*(SELECT|WITH)\b/i.test(sql)) {
    return {
      ok: false,
      errorType: 'syntax',
      title: 'Syntax error on line 1',
      message: 'Queries must begin with SELECT. Check your SQL syntax and try again.',
    };
  }

  // Check missing FROM or obvious syntax typo
  if (/SELEC\b/i.test(sql) || !/\bFROM\b/i.test(sql) || /\bWHERE\s*;?$/i.test(sql)) {
    return {
      ok: false,
      errorType: 'syntax',
      title: 'Syntax error on line 2',
      message: 'Expected a valid FROM clause or complete WHERE predicate near the end of your query.',
    };
  }

  // E6: Restricted PII column request
  const restrictedMatch = sql.match(/\b(aadhaar_no|pan_no|card_number|full_name|phone|dob)\b/i);
  if (restrictedMatch) {
    return {
      ok: false,
      errorType: 'column_blocked',
      title: 'Column not available to your role',
      column: restrictedMatch[1],
      message: `The column "${restrictedMatch[1]}" is protected by policy for Data Analyst. Use the hashed customer_ref column or request temporary access.`,
    };
  }

  // Pick dataset
  let ds = APPROVED_DATASETS[0];
  if (/loan_applications/i.test(sql)) ds = APPROVED_DATASETS[1];
  else if (/branch_daily_summary/i.test(sql)) ds = APPROVED_DATASETS[2];

  let rows = [...ds.sampleRows];
  if (/CHN001/i.test(sql) && rows[0]?.branch_code) {
    const filtered = rows.filter((r) => r.branch_code === 'CHN001');
    if (filtered.length > 0) rows = filtered;
  }

  return {
    ok: true,
    dataset: ds.name,
    columns: Object.keys(rows[0] || {}),
    rows,
    durationMs: 118,
    maskedColumns: Object.keys(rows[0] || {}).filter((c) => c.endsWith('_ref') || c.endsWith('_band')),
  };
}

