export const INITIAL_CONNECTIONS = [
  {
    id: 'conn-core',
    name: 'Core Banking',
    type: 'PostgreSQL',
    shortType: 'PG',
    typeBg: '#EAF0FB',
    typeColor: '#1E40AF',
    host: 'core-pg.internal.fnb.local',
    port: '5432',
    database: 'core_banking_prod',
    username: 'masklens_ro',
    status: 'Healthy',
    statusColor: '#16A34A',
    tables: 74,
    sensitiveCols: 42,
    pendingReview: 6,
    lastScan: 'Today 10:15',
    responseMs: 14,
    uptime: '99.98%',
    sslEnabled: true,
    readOnly: true,
    schedule: 'Daily at 02:00',
    autoScan: true,
    schemas: [
      {
        name: 'public',
        tables: [
          { name: 'customers', rows: '148,920', columns: 14, sensitive: 9 },
          { name: 'accounts', rows: '214,310', columns: 11, sensitive: 5 },
          { name: 'transactions', rows: '4,892,100', columns: 12, sensitive: 4 },
          { name: 'branches', rows: '64', columns: 7, sensitive: 1 },
        ],
      },
      {
        name: 'reporting',
        tables: [
          { name: 'customer_analytics', rows: '148,920', columns: 9, sensitive: 4 },
          { name: 'branch_daily_summary', rows: '18,400', columns: 8, sensitive: 0 },
        ],
      },
      {
        name: 'archive',
        tables: [
          { name: 'closed_accounts_2024', rows: '31,200', columns: 10, sensitive: 5 },
        ],
      },
    ],
    piiBreakdown: [
      { label: 'National IDs (Aadhaar / PAN)', count: 14, color: '#0B1F4B' },
      { label: 'Contact (Phone / Email / Address)', count: 16, color: '#0E7C73' },
      { label: 'Financial (Cards / Account Nos)', count: 8, color: '#2457D6' },
      { label: 'Identity (Name / Date of Birth)', count: 4, color: '#D97706' },
    ],
    scans: [
      { id: 'SCN-409', when: 'Today 10:15', trigger: 'Manual (Rohan Mehta)', duration: '42s', found: '42 sensitive (3 new)', status: 'Completed' },
      { id: 'SCN-402', when: 'Yesterday 02:00', trigger: 'Scheduled', duration: '41s', found: '39 sensitive', status: 'Completed' },
      { id: 'SCN-395', when: '11 Dec 02:00', trigger: 'Scheduled', duration: '44s', found: '39 sensitive', status: 'Completed' },
    ],
  },
  {
    id: 'conn-loans',
    name: 'Loans',
    type: 'MySQL',
    shortType: 'My',
    typeBg: '#FFF4E5',
    typeColor: '#92400E',
    host: 'loans-mysql.internal.fnb.local',
    port: '3306',
    database: 'fnb_loans',
    username: 'masklens_audit_ro',
    status: 'Healthy',
    statusColor: '#16A34A',
    tables: 52,
    sensitiveCols: 28,
    pendingReview: 3,
    lastScan: 'Today 08:30',
    responseMs: 19,
    uptime: '99.95%',
    sslEnabled: true,
    readOnly: true,
    schedule: 'Daily at 03:00',
    autoScan: true,
    schemas: [
      {
        name: 'public',
        tables: [
          { name: 'loan_applications', rows: '64,120', columns: 16, sensitive: 10 },
          { name: 'repayments', rows: '820,400', columns: 9, sensitive: 3 },
          { name: 'guarantors', rows: '28,900', columns: 11, sensitive: 8 },
        ],
      },
      {
        name: 'reporting',
        tables: [
          { name: 'npa_watch', rows: '1,240', columns: 8, sensitive: 2 },
        ],
      },
    ],
    piiBreakdown: [
      { label: 'National IDs (Aadhaar / PAN)', count: 10, color: '#0B1F4B' },
      { label: 'Contact (Phone / Email / Address)', count: 11, color: '#0E7C73' },
      { label: 'Financial (Cards / Account Nos)', count: 5, color: '#2457D6' },
      { label: 'Identity (Name / Date of Birth)', count: 2, color: '#D97706' },
    ],
    scans: [
      { id: 'SCN-406', when: 'Today 08:30', trigger: 'Manual (Rohan Mehta)', duration: '31s', found: '28 sensitive (2 new)', status: 'Completed' },
      { id: 'SCN-399', when: 'Yesterday 03:00', trigger: 'Scheduled', duration: '30s', found: '26 sensitive', status: 'Completed' },
    ],
  },
  {
    id: 'conn-branch',
    name: 'Branch Local',
    type: 'SQLite',
    shortType: 'SQ',
    typeBg: '#EEF1F6',
    typeColor: '#3B475C',
    host: '/var/data/chennai_branch_cache.db',
    port: '—',
    database: 'branch_cache',
    username: 'local_reader',
    status: 'Slow',
    statusColor: '#D97706',
    tables: 22,
    sensitiveCols: 9,
    pendingReview: 0,
    lastScan: 'Yesterday 18:45',
    responseMs: 142,
    uptime: '98.40%',
    sslEnabled: false,
    readOnly: true,
    schedule: 'Weekly (Sunday)',
    autoScan: false,
    schemas: [
      {
        name: 'main',
        tables: [
          { name: 'teller_desk_queue', rows: '4,210', columns: 7, sensitive: 3 },
          { name: 'card_disputes_local', rows: '312', columns: 9, sensitive: 6 },
        ],
      },
    ],
    piiBreakdown: [
      { label: 'National IDs (Aadhaar / PAN)', count: 2, color: '#0B1F4B' },
      { label: 'Contact (Phone / Email / Address)', count: 4, color: '#0E7C73' },
      { label: 'Financial (Cards / Account Nos)', count: 3, color: '#2457D6' },
    ],
    scans: [
      { id: 'SCN-391', when: 'Yesterday 18:45', trigger: 'Scheduled', duration: '1m 18s', found: '9 sensitive', status: 'Slow' },
    ],
  },
];

export const DB_HEALTH_SERIES = {
  'Core Banking': [12, 13, 14, 15, 13, 14, 16, 15, 14, 13, 14, 14],
  Loans: [18, 21, 19, 20, 22, 19, 18, 20, 19, 21, 18, 19],
  'Branch Local': [64, 72, 95, 118, 145, 132, 168, 154, 139, 148, 140, 142],
};

export const DB_INCIDENTS = [
  { id: 'INC-104', db: 'Branch Local', issue: 'High read latency (142 ms average)', when: 'Today 09:20', severity: 'Medium', status: 'Monitoring' },
  { id: 'INC-101', db: 'Core Banking', issue: 'Connection pool brief spike during EOD sync', when: 'Yesterday 23:10', severity: 'Low', status: 'Resolved' },
  { id: 'INC-098', db: 'Loans', issue: 'TLS certificate rotated cleanly', when: '10 Dec 04:00', severity: 'Info', status: 'Resolved' },
];

