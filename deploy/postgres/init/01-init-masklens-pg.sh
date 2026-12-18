#!/bin/sh
set -eu

RO_USER="${PG_RO_USER:-masklens_pg_ro}"
if [ -z "${PG_RO_PASSWORD:-}" ]; then
  echo "[MaskLens PG Init] ERROR: PG_RO_PASSWORD environment variable is required." >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v admin_user="$POSTGRES_USER" \
  -v db_name="$POSTGRES_DB" \
  -v ro_user="$RO_USER" \
  -v ro_pass="$PG_RO_PASSWORD" <<'EOSQL'

-- 1. Create synthetic BFSI schema tables (no real customer PII)
CREATE TABLE IF NOT EXISTS public.customers (
  customer_id    VARCHAR(16) PRIMARY KEY,
  full_name      VARCHAR(100) NOT NULL,
  dob_dt         DATE NOT NULL,
  email          VARCHAR(120) NOT NULL,
  mob_no         VARCHAR(20) NOT NULL,
  pan_no         VARCHAR(10) NOT NULL,
  aadhaar_no     VARCHAR(12) NOT NULL,
  city           VARCHAR(50) NOT NULL,
  home_branch    VARCHAR(10) NOT NULL,
  customer_since DATE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pg_customers_email ON public.customers (email);
CREATE INDEX IF NOT EXISTS idx_pg_customers_branch ON public.customers (home_branch);

CREATE TABLE IF NOT EXISTS public.accounts (
  account_id     VARCHAR(16) PRIMARY KEY,
  customer_id    VARCHAR(16) NOT NULL REFERENCES public.customers(customer_id),
  account_number VARCHAR(20) NOT NULL UNIQUE,
  ifsc_code      VARCHAR(11) NOT NULL,
  acct_type      VARCHAR(20) NOT NULL,
  acct_status    VARCHAR(16) NOT NULL,
  branch_code    VARCHAR(10) NOT NULL,
  balance_inr    NUMERIC(14, 2) NOT NULL,
  opened_on      DATE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pg_accounts_customer ON public.accounts (customer_id);
CREATE INDEX IF NOT EXISTS idx_pg_accounts_branch ON public.accounts (branch_code);

CREATE TABLE IF NOT EXISTS public.transactions (
  txn_id       VARCHAR(20) PRIMARY KEY,
  account_id   VARCHAR(16) NOT NULL REFERENCES public.accounts(account_id),
  txn_ref      VARCHAR(24) NOT NULL UNIQUE,
  txn_amount   NUMERIC(14, 2) NOT NULL,
  txn_type     VARCHAR(10) NOT NULL,
  txn_channel  VARCHAR(16) NOT NULL,
  txn_dt       TIMESTAMP NOT NULL,
  remarks      VARCHAR(120) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pg_txns_account ON public.transactions (account_id);
CREATE INDEX IF NOT EXISTS idx_pg_txns_dt ON public.transactions (txn_dt);

CREATE TABLE IF NOT EXISTS public.cards (
  card_id       VARCHAR(16) PRIMARY KEY,
  customer_id   VARCHAR(16) NOT NULL REFERENCES public.customers(customer_id),
  account_id    VARCHAR(16) NOT NULL REFERENCES public.accounts(account_id),
  card_number   VARCHAR(19) NOT NULL UNIQUE,
  card_network  VARCHAR(16) NOT NULL,
  card_type     VARCHAR(16) NOT NULL,
  expiry_mm_yy  VARCHAR(5) NOT NULL,
  card_status   VARCHAR(16) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pg_cards_customer ON public.cards (customer_id);
CREATE INDEX IF NOT EXISTS idx_pg_cards_account ON public.cards (account_id);

-- 2. Seed deterministic synthetic demo rows only (safe .test domains, synthetic identifiers)
INSERT INTO public.customers (
  customer_id, full_name, dob_dt, email, mob_no, pan_no, aadhaar_no, city, home_branch, customer_since
) VALUES
  ('PGC1001', 'Rohan Synth',   '1991-04-12', 'rohan.synth@example.test',   '9876501001', 'SYNTH1001A', '200000000000', 'Chennai',   'PG001', '2020-01-15'),
  ('PGC1002', 'Ananya Demo',   '1988-09-23', 'ananya.demo@example.test',   '9876501002', 'DEMOP1002B', '300000000004', 'Bengaluru', 'PG002', '2019-06-08'),
  ('PGC1003', 'Vikram Sample', '1994-11-05', 'vikram.sample@example.test', '9876501003', 'SAMPL1003C', '400000000008', 'Coimbatore','PG001', '2021-03-22'),
  ('PGC1004', 'Meera Test',    '1985-02-19', 'meera.test@example.test',    '9876501004', 'TESTP1004D', '500000000002', 'Hyderabad', 'PG003', '2018-11-30'),
  ('PGC1005', 'Karthik Mock',  '1996-07-28', 'karthik.mock@example.test',  '9876501005', 'MOCKP1005E', '600000000006', 'Mumbai',    'PG002', '2022-08-10')
ON CONFLICT (customer_id) DO NOTHING;

INSERT INTO public.accounts (
  account_id, customer_id, account_number, ifsc_code, acct_type, acct_status, branch_code, balance_inr, opened_on
) VALUES
  ('PGA2001', 'PGC1001', '409200011001', 'SAFF0001001', 'SAVINGS', 'ACTIVE', 'PG001', 142500.75, '2020-01-16'),
  ('PGA2002', 'PGC1002', '409200011002', 'SAFF0001002', 'SAVINGS', 'ACTIVE', 'PG002', 289410.00, '2019-06-10'),
  ('PGA2003', 'PGC1003', '409200011003', 'SAFF0001001', 'CURRENT', 'ACTIVE', 'PG001', 512000.50, '2021-03-25'),
  ('PGA2004', 'PGC1004', '409200011004', 'SAFF0001003', 'SAVINGS', 'ACTIVE', 'PG003',  78320.20, '2018-12-02'),
  ('PGA2005', 'PGC1005', '409200011005', 'SAFF0001002', 'SALARY',  'ACTIVE', 'PG002',  96450.00, '2022-08-12')
ON CONFLICT (account_id) DO NOTHING;

INSERT INTO public.transactions (
  txn_id, account_id, txn_ref, txn_amount, txn_type, txn_channel, txn_dt, remarks
) VALUES
  ('PGT3001', 'PGA2001', 'PGTXNSYNTH0001', 12500.00, 'CREDIT', 'NEFT', '2026-11-10 10:15:00', 'SYNTHETIC_SALARY_CREDIT'),
  ('PGT3002', 'PGA2001', 'PGTXNSYNTH0002',  1850.50, 'DEBIT',  'UPI',  '2026-11-12 18:40:00', 'SYNTHETIC_UTILITY_BILL'),
  ('PGT3003', 'PGA2002', 'PGTXNSYNTH0003', 45000.00, 'CREDIT', 'IMPS', '2026-11-14 09:05:00', 'SYNTHETIC_REMITTANCE'),
  ('PGT3004', 'PGA2003', 'PGTXNSYNTH0004', 22000.00, 'DEBIT',  'RTGS', '2026-11-15 14:22:00', 'SYNTHETIC_VENDOR_SETTLEMENT'),
  ('PGT3005', 'PGA2004', 'PGTXNSYNTH0005',  3400.00, 'DEBIT',  'CARD', '2026-11-16 20:11:00', 'SYNTHETIC_POS_PURCHASE'),
  ('PGT3006', 'PGA2005', 'PGTXNSYNTH0006',  9500.00, 'CREDIT', 'UPI',  '2026-11-17 11:30:00', 'SYNTHETIC_REFUND')
ON CONFLICT (txn_id) DO NOTHING;

INSERT INTO public.cards (
  card_id, customer_id, account_id, card_number, card_network, card_type, expiry_mm_yy, card_status
) VALUES
  ('PGD4001', 'PGC1001', 'PGA2001', '4111111111111111', 'VISA',       'DEBIT',  '08/29', 'ACTIVE'),
  ('PGD4002', 'PGC1002', 'PGA2002', '5500000000000004', 'MASTERCARD', 'CREDIT', '11/28', 'ACTIVE'),
  ('PGD4003', 'PGC1003', 'PGA2003', '4012888888881881', 'VISA',       'DEBIT',  '04/30', 'ACTIVE'),
  ('PGD4004', 'PGC1004', 'PGA2004', '5105105105105100', 'MASTERCARD', 'DEBIT',  '02/29', 'ACTIVE'),
  ('PGD4005', 'PGC1005', 'PGA2005', '4222222222222',    'VISA',       'CREDIT', '09/30', 'BLOCKED')
ON CONFLICT (card_id) DO NOTHING;

-- 3. Create dedicated least-privilege READ-ONLY role (no superuser, no createdb, no createrole)
SELECT format(
  'CREATE ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT',
  :'ro_user',
  :'ro_pass'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'ro_user')
\gexec

SELECT format('ALTER ROLE %I SET default_transaction_read_only = on', :'ro_user') \gexec

-- 4. Revoke PUBLIC defaults and grant strictly CONNECT + schema USAGE + SELECT
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db_name') \gexec
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db_name', :'ro_user') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'ro_user') \gexec
SELECT format('REVOKE CREATE ON SCHEMA public FROM %I', :'ro_user') \gexec
SELECT format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', :'ro_user') \gexec
SELECT format('GRANT SELECT ON ALL TABLES IN SCHEMA public TO %I', :'ro_user') \gexec

-- 5. Ensure future tables created in public also receive SELECT-only privileges
SELECT format(
  'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM %I',
  :'admin_user',
  :'ro_user'
) \gexec
SELECT format(
  'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT ON TABLES TO %I',
  :'admin_user',
  :'ro_user'
) \gexec

EOSQL

echo "[MaskLens PG Init] Synthetic BFSI schema, seed rows, and read-only role '${RO_USER}' initialized cleanly."
