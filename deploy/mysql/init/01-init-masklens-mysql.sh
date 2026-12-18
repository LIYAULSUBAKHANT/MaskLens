#!/bin/sh
set -eu

RO_USER="${MYSQL_RO_USER:-masklens_mysql_ro}"
DB_NAME="${MYSQL_DATABASE:-masklens_mysql_bank}"

if [ -z "${MYSQL_RO_PASSWORD:-}" ]; then
  echo "[MaskLens MySQL Init] ERROR: MYSQL_RO_PASSWORD environment variable is required." >&2
  exit 1
fi

MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" mysql --protocol=socket -u root <<EOSQL
CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE \`${DB_NAME}\`;

CREATE TABLE IF NOT EXISTS customers (
  cust_seq_id           BIGINT AUTO_INCREMENT PRIMARY KEY,
  cif_code              VARCHAR(18)  NOT NULL UNIQUE,
  customer_full_name    VARCHAR(120) NOT NULL,
  birth_date            DATE         NOT NULL,
  primary_email         VARCHAR(140) NOT NULL,
  mobile_number         VARCHAR(20)  NOT NULL,
  tax_pan_id            CHAR(10)     NOT NULL,
  national_id_uid       CHAR(12)     NOT NULL,
  residential_city      VARCHAR(60)  NOT NULL,
  kyc_verified          TINYINT(1)   NOT NULL DEFAULT 1,
  onboarded_at          DATETIME     NOT NULL,
  INDEX idx_my_cust_email (primary_email),
  INDEX idx_my_cust_city (residential_city)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS accounts (
  acct_seq_id       BIGINT AUTO_INCREMENT PRIMARY KEY,
  cust_seq_id       BIGINT         NOT NULL,
  iban_acct_no      VARCHAR(24)    NOT NULL UNIQUE,
  routing_ifsc      CHAR(11)       NOT NULL,
  account_category  ENUM('SAVINGS','CURRENT','WEALTH','SALARY') NOT NULL,
  account_status    VARCHAR(16)    NOT NULL,
  branch_region     VARCHAR(32)    NOT NULL,
  ledger_balance    DECIMAL(15, 2) NOT NULL,
  opened_date       DATE           NOT NULL,
  CONSTRAINT fk_my_acct_cust FOREIGN KEY (cust_seq_id) REFERENCES customers(cust_seq_id),
  INDEX idx_my_acct_cust (cust_seq_id),
  INDEX idx_my_acct_region (branch_region)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS transactions (
  txn_seq_id     BIGINT AUTO_INCREMENT PRIMARY KEY,
  acct_seq_id    BIGINT         NOT NULL,
  utr_reference  VARCHAR(32)    NOT NULL UNIQUE,
  txn_direction  ENUM('CREDIT','DEBIT') NOT NULL,
  payment_rail   VARCHAR(20)    NOT NULL,
  amount_inr     DECIMAL(15, 2) NOT NULL,
  merchant_memo  VARCHAR(140)   NOT NULL,
  settled_at     DATETIME       NOT NULL,
  CONSTRAINT fk_my_txn_acct FOREIGN KEY (acct_seq_id) REFERENCES accounts(acct_seq_id),
  INDEX idx_my_txn_acct (acct_seq_id),
  INDEX idx_my_txn_settled (settled_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cards (
  card_seq_id      BIGINT AUTO_INCREMENT PRIMARY KEY,
  cust_seq_id      BIGINT      NOT NULL,
  acct_seq_id      BIGINT      NOT NULL,
  pan_card_number  VARCHAR(19) NOT NULL UNIQUE,
  network_brand    VARCHAR(16) NOT NULL,
  card_tier        VARCHAR(24) NOT NULL,
  valid_thru       CHAR(5)     NOT NULL,
  card_state       VARCHAR(16) NOT NULL,
  CONSTRAINT fk_my_card_cust FOREIGN KEY (cust_seq_id) REFERENCES customers(cust_seq_id),
  CONSTRAINT fk_my_card_acct FOREIGN KEY (acct_seq_id) REFERENCES accounts(acct_seq_id),
  INDEX idx_my_card_cust (cust_seq_id),
  INDEX idx_my_card_acct (acct_seq_id)
) ENGINE=InnoDB;

INSERT IGNORE INTO customers (
  cust_seq_id, cif_code, customer_full_name, birth_date, primary_email, mobile_number, tax_pan_id, national_id_uid, residential_city, kyc_verified, onboarded_at
) VALUES
  (1, 'MYCIF1001', 'Neha MySQLSynth',   '1990-05-14', 'neha.mysql@example.test',   '9840102001', 'MYPAN1001A', '200000000000', 'Chennai',   1, '2020-02-10 09:30:00'),
  (2, 'MYCIF1002', 'Arjun DemoBank',    '1987-11-02', 'arjun.demo@example.test',   '9840102002', 'MYPAN1002B', '300000000004', 'Bengaluru', 1, '2019-07-18 11:15:00'),
  (3, 'MYCIF1003', 'Priya SynthTest',   '1993-03-27', 'priya.synth@example.test',  '9840102003', 'MYPAN1003C', '400000000008', 'Madurai',   1, '2021-09-04 14:45:00'),
  (4, 'MYCIF1004', 'Siddharth MockRow', '1984-08-19', 'siddharth.mock@example.test','9840102004','MYPAN1004D', '500000000002', 'Kochi',     0, '2018-04-22 16:00:00'),
  (5, 'MYCIF1005', 'Kavya SampleUser',  '1995-12-09', 'kavya.sample@example.test', '9840102005', 'MYPAN1005E', '600000000006', 'Pune',      1, '2022-06-11 10:05:00');

INSERT IGNORE INTO accounts (
  acct_seq_id, cust_seq_id, iban_acct_no, routing_ifsc, account_category, account_status, branch_region, ledger_balance, opened_date
) VALUES
  (1, 1, '509100022001', 'SAFF0002001', 'SAVINGS', 'ACTIVE', 'SOUTH_TN', 184250.50, '2020-02-12'),
  (2, 2, '509100022002', 'SAFF0002002', 'WEALTH',  'ACTIVE', 'SOUTH_KA', 642900.00, '2019-07-20'),
  (3, 3, '509100022003', 'SAFF0002003', 'CURRENT', 'ACTIVE', 'SOUTH_TN', 318450.25, '2021-09-06'),
  (4, 4, '509100022004', 'SAFF0002004', 'SAVINGS', 'DORMANT','SOUTH_KL',  42110.80, '2018-04-25'),
  (5, 5, '509100022005', 'SAFF0002005', 'SALARY',  'ACTIVE', 'WEST_MH',  127600.00, '2022-06-14');

INSERT IGNORE INTO transactions (
  txn_seq_id, acct_seq_id, utr_reference, txn_direction, payment_rail, amount_inr, merchant_memo, settled_at
) VALUES
  (1, 1, 'MYUTR2026120101', 'CREDIT', 'NEFT',  42000.00, 'SYNTHETIC_PAYROLL_DISBURSAL', '2026-12-01 09:15:00'),
  (2, 1, 'MYUTR2026120202', 'DEBIT',  'UPI',    2450.75, 'SYNTHETIC_UTILITY_AUTOPAY',   '2026-12-02 18:20:00'),
  (3, 2, 'MYUTR2026120303', 'CREDIT', 'RTGS', 125000.00, 'SYNTHETIC_TREASURY_INFLOW',   '2026-12-03 11:40:00'),
  (4, 3, 'MYUTR2026120404', 'DEBIT',  'IMPS',  18900.00, 'SYNTHETIC_SUPPLIER_PAYOUT',   '2026-12-04 15:10:00'),
  (5, 4, 'MYUTR2026120505', 'DEBIT',  'CARD',   1299.00, 'SYNTHETIC_RETAIL_POS',        '2026-12-05 20:05:00'),
  (6, 5, 'MYUTR2026120606', 'CREDIT', 'UPI',    7800.00, 'SYNTHETIC_CASHBACK_CREDIT',   '2026-12-06 12:50:00');

INSERT IGNORE INTO cards (
  card_seq_id, cust_seq_id, acct_seq_id, pan_card_number, network_brand, card_tier, valid_thru, card_state
) VALUES
  (1, 1, 1, '4111111111111111', 'VISA',       'PLATINUM', '09/29', 'ACTIVE'),
  (2, 2, 2, '5500000000000004', 'MASTERCARD', 'WORLD',    '12/28', 'ACTIVE'),
  (3, 3, 3, '4012888888881881', 'VISA',       'CORPORATE','03/30', 'ACTIVE'),
  (4, 4, 4, '5105105105105100', 'MASTERCARD', 'CLASSIC',  '05/28', 'FROZEN'),
  (5, 5, 5, '4222222222222',    'VISA',       'SIGNATURE','10/30', 'ACTIVE');

CREATE USER IF NOT EXISTS '${RO_USER}'@'%' IDENTIFIED BY '${MYSQL_RO_PASSWORD}';
CREATE USER IF NOT EXISTS '${RO_USER}'@'localhost' IDENTIFIED BY '${MYSQL_RO_PASSWORD}';
GRANT SELECT ON \`${DB_NAME}\`.* TO '${RO_USER}'@'%';
GRANT SELECT ON \`${DB_NAME}\`.* TO '${RO_USER}'@'localhost';
FLUSH PRIVILEGES;
EOSQL

echo "[MaskLens MySQL Init] Synthetic BFSI schema, seed rows, and SELECT-only user '${RO_USER}' initialized cleanly."
