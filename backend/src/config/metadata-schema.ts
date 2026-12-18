import type Database from 'better-sqlite3';

/**
 * Applies the baseline DDL for all MaskLens metadata tables, base indexes,
 * and append-only audit triggers in strict dependency order.
 */
export function applyMetadataSchemaDdl(metadataDb: Database.Database): void {
  metadataDb.exec(`
    CREATE TABLE IF NOT EXISTS system_metadata (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS schema_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      database_name TEXT NOT NULL,
      database_path_identifier TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
      table_count INTEGER NOT NULL DEFAULT 0,
      view_count INTEGER NOT NULL DEFAULT 0,
      column_count INTEGER NOT NULL DEFAULT 0,
      foreign_key_count INTEGER NOT NULL DEFAULT 0,
      index_count INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS schema_tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NOT NULL REFERENCES schema_scans(id) ON DELETE CASCADE,
      table_name TEXT NOT NULL,
      object_type TEXT NOT NULL CHECK (object_type IN ('table', 'view')),
      is_virtual INTEGER NOT NULL DEFAULT 0,
      is_without_rowid INTEGER NOT NULL DEFAULT 0,
      is_strict INTEGER NOT NULL DEFAULT 0,
      UNIQUE (scan_id, table_name)
    );

    CREATE TABLE IF NOT EXISTS schema_columns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_id INTEGER NOT NULL REFERENCES schema_tables(id) ON DELETE CASCADE,
      column_name TEXT NOT NULL,
      ordinal_position INTEGER NOT NULL,
      declared_type TEXT NOT NULL,
      is_not_null INTEGER NOT NULL DEFAULT 0,
      default_expression TEXT,
      primary_key_position INTEGER NOT NULL DEFAULT 0,
      hidden_status INTEGER NOT NULL DEFAULT 0,
      UNIQUE (table_id, column_name)
    );

    CREATE TABLE IF NOT EXISTS schema_foreign_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NOT NULL REFERENCES schema_scans(id) ON DELETE CASCADE,
      source_table TEXT NOT NULL,
      source_column TEXT NOT NULL,
      referenced_table TEXT NOT NULL,
      referenced_column TEXT,
      foreign_key_id INTEGER NOT NULL,
      sequence_number INTEGER NOT NULL,
      on_update TEXT NOT NULL,
      on_delete TEXT NOT NULL,
      match_type TEXT NOT NULL,
      is_resolved INTEGER NOT NULL DEFAULT 1,
      UNIQUE (scan_id, source_table, foreign_key_id, sequence_number)
    );

    CREATE TABLE IF NOT EXISTS schema_indexes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_id INTEGER NOT NULL REFERENCES schema_tables(id) ON DELETE CASCADE,
      index_name TEXT NOT NULL,
      is_unique INTEGER NOT NULL DEFAULT 0,
      is_partial INTEGER NOT NULL DEFAULT 0,
      origin TEXT NOT NULL,
      indexed_columns TEXT NOT NULL,
      UNIQUE (table_id, index_name)
    );

    CREATE INDEX IF NOT EXISTS idx_schema_scans_status_id
      ON schema_scans (status, id DESC);

    CREATE INDEX IF NOT EXISTS idx_schema_tables_scan
      ON schema_tables (scan_id, table_name);

    CREATE INDEX IF NOT EXISTS idx_schema_columns_table
      ON schema_columns (table_id, ordinal_position);

    CREATE INDEX IF NOT EXISTS idx_schema_fks_scan
      ON schema_foreign_keys (scan_id, source_table);

    CREATE INDEX IF NOT EXISTS idx_schema_indexes_table
      ON schema_indexes (table_id);

    CREATE TABLE IF NOT EXISTS pii_detection_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_scan_id INTEGER NOT NULL REFERENCES schema_scans(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
      sample_limit INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      total_tables INTEGER NOT NULL DEFAULT 0,
      total_columns INTEGER NOT NULL DEFAULT 0,
      analyzed_columns INTEGER NOT NULL DEFAULT 0,
      candidate_columns INTEGER NOT NULL DEFAULT 0,
      detection_errors TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pii_detection_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      detection_run_id INTEGER NOT NULL REFERENCES pii_detection_runs(id) ON DELETE CASCADE,
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      candidate_pii_type TEXT NOT NULL,
      sample_count INTEGER NOT NULL DEFAULT 0,
      regex_match_count INTEGER NOT NULL DEFAULT 0,
      validated_match_count INTEGER NOT NULL DEFAULT 0,
      match_ratio REAL NOT NULL DEFAULT 0,
      confidence_score INTEGER NOT NULL DEFAULT 0,
      confidence_level TEXT NOT NULL CHECK (confidence_level IN ('HIGH', 'MEDIUM', 'LOW')),
      detection_methods TEXT NOT NULL,
      evidence_summary TEXT NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (review_status IN ('PENDING_REVIEW', 'CONFIRMED', 'DISMISSED')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (detection_run_id, table_name, column_name)
    );

    CREATE INDEX IF NOT EXISTS idx_pii_runs_scan
      ON pii_detection_runs (schema_scan_id, id DESC);

    CREATE INDEX IF NOT EXISTS idx_pii_results_run
      ON pii_detection_results (detection_run_id, confidence_score DESC);

    CREATE INDEX IF NOT EXISTS idx_pii_results_filter
      ON pii_detection_results (detection_run_id, table_name, candidate_pii_type, confidence_level, review_status);

    CREATE TABLE IF NOT EXISTS classification_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pii_type TEXT NOT NULL UNIQUE,
      classification TEXT NOT NULL CHECK (classification IN ('PII_HIGH', 'FINANCIAL_CONFIDENTIAL', 'PUBLIC', 'QUARANTINED')),
      minimum_confidence INTEGER NOT NULL DEFAULT 85,
      requires_review INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS classification_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schema_scan_id INTEGER NOT NULL REFERENCES schema_scans(id) ON DELETE CASCADE,
      detection_run_id INTEGER NOT NULL REFERENCES pii_detection_runs(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('COMPLETED', 'FAILED')),
      total_columns INTEGER NOT NULL DEFAULT 0,
      classified_count INTEGER NOT NULL DEFAULT 0,
      quarantined_count INTEGER NOT NULL DEFAULT 0,
      pending_review_count INTEGER NOT NULL DEFAULT 0,
      new_columns_quarantined INTEGER NOT NULL DEFAULT 0,
      drifted_columns_quarantined INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS column_classifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id TEXT NOT NULL,
      schema_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      declared_type TEXT NOT NULL DEFAULT '',
      pii_detection_result_id INTEGER REFERENCES pii_detection_results(id) ON DELETE SET NULL,
      pii_type TEXT,
      confidence_score INTEGER NOT NULL DEFAULT 0,
      confidence_level TEXT NOT NULL DEFAULT 'LOW' CHECK (confidence_level IN ('HIGH', 'MEDIUM', 'LOW')),
      suggested_classification TEXT NOT NULL CHECK (suggested_classification IN ('PII_HIGH', 'FINANCIAL_CONFIDENTIAL', 'PUBLIC', 'QUARANTINED')),
      current_classification TEXT NOT NULL CHECK (current_classification IN ('PII_HIGH', 'FINANCIAL_CONFIDENTIAL', 'PUBLIC', 'QUARANTINED')),
      review_status TEXT NOT NULL CHECK (review_status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'CHANGED')),
      is_quarantined INTEGER NOT NULL DEFAULT 1,
      reviewed_by TEXT,
      reviewed_at TEXT,
      review_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (connection_id, schema_name, table_name COLLATE NOCASE, column_name COLLATE NOCASE)
    );

    CREATE TABLE IF NOT EXISTS classification_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      classification_id INTEGER NOT NULL REFERENCES column_classifications(id) ON DELETE CASCADE,
      previous_classification TEXT,
      new_classification TEXT NOT NULL CHECK (new_classification IN ('PII_HIGH', 'FINANCIAL_CONFIDENTIAL', 'PUBLIC', 'QUARANTINED')),
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_col_cls_status
      ON column_classifications (current_classification, review_status, is_quarantined);

    CREATE INDEX IF NOT EXISTS idx_col_cls_table
      ON column_classifications (table_name, column_name);

    CREATE INDEX IF NOT EXISTS idx_cls_history_cls_id
      ON classification_history (classification_id, id DESC);

    CREATE TABLE IF NOT EXISTS auth_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      account_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE', 'DISABLED', 'LOCKED')),
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS auth_refresh_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      token_family_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      replaced_by_token_id INTEGER REFERENCES auth_refresh_tokens(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS auth_login_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      normalized_username TEXT NOT NULL,
      attempted_at TEXT NOT NULL,
      success INTEGER NOT NULL CHECK (success IN (0, 1)),
      failure_reason_code TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_auth_users_username
      ON auth_users (username COLLATE NOCASE);

    CREATE INDEX IF NOT EXISTS idx_auth_users_email
      ON auth_users (email COLLATE NOCASE);

    CREATE INDEX IF NOT EXISTS idx_auth_refresh_user
      ON auth_refresh_tokens (user_id, revoked_at);

    CREATE INDEX IF NOT EXISTS idx_auth_refresh_family
      ON auth_refresh_tokens (token_family_id);

    CREATE INDEX IF NOT EXISTS idx_auth_attempts_user_time
      ON auth_login_attempts (normalized_username, attempted_at);

    CREATE TABLE IF NOT EXISTS rbac_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT NOT NULL DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rbac_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'GENERAL',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rbac_user_roles (
      user_id INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      role_id INTEGER NOT NULL REFERENCES rbac_roles(id) ON DELETE CASCADE,
      assigned_by TEXT,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS rbac_role_permissions (
      role_id INTEGER NOT NULL REFERENCES rbac_roles(id) ON DELETE CASCADE,
      permission_id INTEGER NOT NULL REFERENCES rbac_permissions(id) ON DELETE CASCADE,
      assigned_by TEXT,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (role_id, permission_id)
    );

    CREATE TABLE IF NOT EXISTS rbac_audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      actor_user_id INTEGER REFERENCES auth_users(id) ON DELETE SET NULL,
      actor_username TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id INTEGER NOT NULL,
      target_name TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_rbac_roles_name
      ON rbac_roles (name COLLATE NOCASE);

    CREATE INDEX IF NOT EXISTS idx_rbac_perms_code
      ON rbac_permissions (code COLLATE NOCASE);

    CREATE INDEX IF NOT EXISTS idx_rbac_user_roles_user
      ON rbac_user_roles (user_id);

    CREATE INDEX IF NOT EXISTS idx_rbac_user_roles_role
      ON rbac_user_roles (role_id);

    CREATE INDEX IF NOT EXISTS idx_rbac_audit_events_created
      ON rbac_audit_events (id DESC);

    CREATE TABLE IF NOT EXISTS masking_strategies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      strategy_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      strategy_type TEXT NOT NULL CHECK (strategy_type IN ('FULL_MASK', 'PARTIAL_MASK', 'LAST4', 'FIRST4', 'EMAIL_MASK', 'CUSTOM_PATTERN')),
      configuration_json TEXT NOT NULL DEFAULT '{}',
      description TEXT NOT NULL DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS masking_policies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      policy_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT NOT NULL DEFAULT '',
      role_id INTEGER NOT NULL REFERENCES rbac_roles(id) ON DELETE RESTRICT,
      column_classification_id INTEGER NOT NULL REFERENCES column_classifications(id) ON DELETE RESTRICT,
      access_type TEXT NOT NULL CHECK (access_type IN ('ALLOW', 'MASK', 'DENY')),
      masking_strategy_id INTEGER REFERENCES masking_strategies(id) ON DELETE RESTRICT,
      policy_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (policy_status IN ('DRAFT', 'ACTIVE', 'DISABLED')),
      priority INTEGER NOT NULL DEFAULT 100,
      version INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS policy_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      policy_id INTEGER NOT NULL REFERENCES masking_policies(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      previous_configuration TEXT,
      new_configuration TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      change_reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (policy_id, version_number)
    );

    CREATE TABLE IF NOT EXISTS policy_audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER REFERENCES auth_users(id) ON DELETE SET NULL,
      actor_username TEXT NOT NULL,
      action TEXT NOT NULL,
      policy_id INTEGER REFERENCES masking_policies(id) ON DELETE SET NULL,
      resource_type TEXT NOT NULL,
      resource_id INTEGER,
      event_data TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_policy_role_col
      ON masking_policies (role_id, column_classification_id)
      WHERE policy_status = 'ACTIVE';

    CREATE INDEX IF NOT EXISTS idx_policies_role_col_status
      ON masking_policies (role_id, column_classification_id, policy_status, priority DESC);

    CREATE INDEX IF NOT EXISTS idx_policies_column_status
      ON masking_policies (column_classification_id, policy_status);

    CREATE INDEX IF NOT EXISTS idx_policy_versions_policy
      ON policy_versions (policy_id, version_number DESC);

    CREATE INDEX IF NOT EXISTS idx_policy_audit_events_id
      ON policy_audit_events (id DESC);

    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chain_seq INTEGER NOT NULL UNIQUE,
      event_id TEXT NOT NULL UNIQUE,
      actor_user_id INTEGER,
      event_type TEXT NOT NULL,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      outcome TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE', 'REJECTED', 'ALLOW', 'DENY', 'VALID', 'INVALID', 'EMPTY')),
      reason_code TEXT,
      request_id TEXT,
      source_ip TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      previous_hash TEXT NOT NULL,
      event_hash TEXT NOT NULL,
      chain_version TEXT NOT NULL DEFAULT '1.0'
    );

    CREATE TABLE IF NOT EXISTS audit_chain_head (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_seq INTEGER NOT NULL,
      last_event_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_events_seq
      ON audit_events (chain_seq ASC);

    CREATE INDEX IF NOT EXISTS idx_audit_events_filter
      ON audit_events (event_type, outcome, actor_user_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_audit_events_created
      ON audit_events (created_at DESC, id DESC);

    CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_update
    BEFORE UPDATE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'audit_events records are append-only and cannot be modified');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_delete
    BEFORE DELETE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'audit_events records are append-only and cannot be deleted');
    END;

    CREATE TABLE IF NOT EXISTS access_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_user_id INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      resource_type TEXT NOT NULL DEFAULT 'COLUMN' CHECK (resource_type IN ('COLUMN')),
      source_id TEXT NOT NULL DEFAULT 'saffron_bank',
      schema_name TEXT NOT NULL DEFAULT 'main',
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      column_classification_id INTEGER NOT NULL REFERENCES column_classifications(id) ON DELETE RESTRICT,
      requested_access_level TEXT NOT NULL CHECK (requested_access_level IN ('ALLOW', 'MASK')),
      justification TEXT NOT NULL,
      supporting_context TEXT,
      requested_duration_minutes INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS access_request_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_request_id INTEGER NOT NULL UNIQUE REFERENCES access_requests(id) ON DELETE CASCADE,
      approver_user_id INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE RESTRICT,
      decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
      approval_reason TEXT NOT NULL,
      approved_scope_json TEXT NOT NULL,
      decided_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS temporary_access_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_request_id INTEGER NOT NULL UNIQUE REFERENCES access_requests(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      column_classification_id INTEGER NOT NULL REFERENCES column_classifications(id) ON DELETE RESTRICT,
      resource_scope_json TEXT NOT NULL,
      access_level TEXT NOT NULL CHECK (access_level IN ('ALLOW', 'MASK')),
      granted_by INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE RESTRICT,
      starts_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      revoked_by INTEGER REFERENCES auth_users(id) ON DELETE RESTRICT,
      revocation_reason TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'REVOKED')),
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_pending_access_req
      ON access_requests (requester_user_id, column_classification_id)
      WHERE status = 'PENDING';

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_temp_grant
      ON temporary_access_grants (user_id, column_classification_id)
      WHERE status = 'ACTIVE';

    CREATE INDEX IF NOT EXISTS idx_access_requests_status
      ON access_requests (status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_access_requests_requester
      ON access_requests (requester_user_id, status, id DESC);

    CREATE INDEX IF NOT EXISTS idx_temp_grants_lookup
      ON temporary_access_grants (user_id, column_classification_id, status, expires_at);

    CREATE TABLE IF NOT EXISTS sentinel_defense_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      connection_id TEXT NOT NULL,
      schema_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      column_classification_id INTEGER NOT NULL REFERENCES column_classifications(id) ON DELETE RESTRICT,
      role_id INTEGER NOT NULL REFERENCES rbac_roles(id) ON DELETE RESTRICT,
      role_name TEXT NOT NULL,
      recommended_access_type TEXT NOT NULL CHECK (recommended_access_type IN ('MASK', 'DENY')),
      recommended_strategy_type TEXT NOT NULL CHECK (recommended_strategy_type IN ('FULL_MASK', 'PARTIAL_MASK', 'LAST4', 'FIRST4', 'EMAIL_MASK', 'CUSTOM_PATTERN')),
      masking_strategy_id INTEGER REFERENCES masking_strategies(id) ON DELETE RESTRICT,
      evidence_summary TEXT NOT NULL,
      expected_impact TEXT NOT NULL,
      reproduced_scenario_json TEXT,
      simulation_result_json TEXT NOT NULL,
      source_model TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('PENDING_APPROVAL', 'APPROVED_AND_VERIFIED', 'REJECTED', 'VERIFICATION_FAILED')),
      applied_policy_id INTEGER REFERENCES masking_policies(id) ON DELETE SET NULL,
      replay_result_json TEXT,
      created_by_user_id INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE RESTRICT,
      created_by_username TEXT NOT NULL,
      reviewed_by_user_id INTEGER REFERENCES auth_users(id) ON DELETE RESTRICT,
      reviewed_by_username TEXT,
      review_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sentinel_drafts_status
      ON sentinel_defense_drafts (status, id DESC);
  `);
}
