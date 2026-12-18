import type Database from 'better-sqlite3';
import { getMetadataDatabase } from './database';
import { migrateConnectionScopedMetadataColumns } from './metadata-migrations';
import { applyMetadataSchemaDdl } from './metadata-schema';

interface SystemMetadataEntry {
  key: string;
  value: string;
}

/**
 * Initializes the separate MaskLens metadata database in strict dependency order:
 * 1. Read-only safety check & foreign_keys enforcement
 * 2. Baseline DDL (tables, indexes, triggers)
 * 3. Incremental connection-scoping migrations & indexes
 * 4. System metadata & default classification rules
 * 5. Default RBAC catalog, default masking strategies & audit chain head
 */
export function initializeMetadataDatabase(): void {
  const metadataDb = getMetadataDatabase();

  if (metadataDb.readonly) {
    throw new Error(
      '[MaskLens] Cannot initialize metadata schema: metadata database is read-only.'
    );
  }

  metadataDb.pragma('foreign_keys = ON');

  applyMetadataSchemaDdl(metadataDb);
  migrateConnectionScopedMetadataColumns(metadataDb);

  seedSystemMetadata(metadataDb);
  seedDefaultClassificationRules(metadataDb);
  seedDefaultRbacCatalog(metadataDb);
  seedDefaultMaskingStrategies(metadataDb);
  seedAuditChainHead(metadataDb);
}

function seedSystemMetadata(metadataDb: Database.Database): void {
  const seedEntries: readonly SystemMetadataEntry[] = [
    { key: 'application_name', value: 'MaskLens' },
    { key: 'stage', value: '2' },
    { key: 'metadata_schema_version', value: '1' },
    { key: 'initialized_at', value: new Date().toISOString() },
  ];

  const insertIfMissing = metadataDb.prepare<[string, string]>(
    `INSERT OR IGNORE INTO system_metadata (key, value) VALUES (?, ?)`
  );

  const runSeed = metadataDb.transaction((entries: readonly SystemMetadataEntry[]) => {
    for (const entry of entries) {
      insertIfMissing.run(entry.key, entry.value);
    }
  });

  runSeed(seedEntries);
}

function seedDefaultClassificationRules(metadataDb: Database.Database): void {
  const defaultRules: ReadonlyArray<{
    piiType: string;
    classification: 'PII_HIGH' | 'FINANCIAL_CONFIDENTIAL' | 'PUBLIC' | 'QUARANTINED';
    minimumConfidence: number;
    requiresReview: number;
  }> = [
    { piiType: 'PAN', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: 0 },
    { piiType: 'AADHAAR', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: 0 },
    {
      piiType: 'CARD_NUMBER',
      classification: 'PII_HIGH',
      minimumConfidence: 85,
      requiresReview: 0,
    },
    { piiType: 'EMAIL', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: 0 },
    { piiType: 'PHONE', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: 0 },
    {
      piiType: 'DATE_OF_BIRTH',
      classification: 'PII_HIGH',
      minimumConfidence: 85,
      requiresReview: 0,
    },
    {
      piiType: 'PERSON_NAME',
      classification: 'PII_HIGH',
      minimumConfidence: 85,
      requiresReview: 1,
    },
    { piiType: 'ADDRESS', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: 1 },
    {
      piiType: 'BANK_ACCOUNT_NUMBER',
      classification: 'FINANCIAL_CONFIDENTIAL',
      minimumConfidence: 85,
      requiresReview: 0,
    },
    {
      piiType: 'ACCOUNT_IDENTIFIER',
      classification: 'FINANCIAL_CONFIDENTIAL',
      minimumConfidence: 85,
      requiresReview: 1,
    },
    {
      piiType: 'IFSC',
      classification: 'FINANCIAL_CONFIDENTIAL',
      minimumConfidence: 85,
      requiresReview: 0,
    },
    {
      piiType: 'CUSTOMER_IDENTIFIER',
      classification: 'FINANCIAL_CONFIDENTIAL',
      minimumConfidence: 85,
      requiresReview: 1,
    },
  ];

  const insertRule = metadataDb.prepare<[string, string, number, number]>(
    `INSERT OR IGNORE INTO classification_rules (
      pii_type,
      classification,
      minimum_confidence,
      requires_review,
      enabled
    ) VALUES (?, ?, ?, ?, 1)`
  );

  const seedRules = metadataDb.transaction(() => {
    for (const rule of defaultRules) {
      insertRule.run(
        rule.piiType,
        rule.classification,
        rule.minimumConfidence,
        rule.requiresReview
      );
    }
  });

  seedRules();
}

function seedDefaultRbacCatalog(metadataDb: Database.Database): void {
  const defaultRoles: ReadonlyArray<{ name: string; description: string }> = [
    {
      name: 'ADMIN',
      description: 'Full platform, user, role, classification, policy, and audit administration.',
    },
    {
      name: 'SECURITY_OFFICER',
      description: 'Reviews PII classifications, manages masking policies, and audits compliance.',
    },
    {
      name: 'SUPPORT',
      description: 'Customer support operations with masked query execution and policy inspection.',
    },
    {
      name: 'ANALYST',
      description: 'Analytical consumer with masked query execution and policy visibility.',
    },
    {
      name: 'AUDITOR',
      description: 'Compliance reviewer with read-only audit inspection and verification access.',
    },
    {
      name: 'DEVELOPER',
      description:
        'Technical operator with schema scanning, policy viewing, and masked query execution.',
    },
  ];

  const defaultPermissions: ReadonlyArray<{
    code: string;
    description: string;
    category: string;
  }> = [
    {
      code: 'USER_MANAGE',
      description: 'Create and manage user accounts',
      category: 'ADMINISTRATION',
    },
    {
      code: 'ROLE_MANAGE',
      description: 'Create/update roles and assign roles or permissions',
      category: 'ADMINISTRATION',
    },
    {
      code: 'DATASOURCE_MANAGE',
      description: 'Configure and manage database connections',
      category: 'INFRASTRUCTURE',
    },
    {
      code: 'SCHEMA_SCAN',
      description: 'Trigger schema discovery and PII detection scans',
      category: 'DISCOVERY',
    },
    {
      code: 'CLASSIFICATION_REVIEW',
      description: 'Approve, reject, or change column PII classifications',
      category: 'GOVERNANCE',
    },
    {
      code: 'POLICY_VIEW',
      description: 'View masking policies and classification state',
      category: 'GOVERNANCE',
    },
    {
      code: 'POLICY_MANAGE',
      description: 'Create and update data masking policies',
      category: 'GOVERNANCE',
    },
    {
      code: 'QUERY_EXECUTE',
      description: 'Execute queries through the masking gateway',
      category: 'DATA_ACCESS',
    },
    {
      code: 'AUDIT_VIEW',
      description: 'View RBAC and platform audit logs',
      category: 'COMPLIANCE',
    },
    {
      code: 'AUDIT_VERIFY',
      description: 'Verify integrity of audit logs and compliance records',
      category: 'COMPLIANCE',
    },
  ];

  const defaultRolePermissions: ReadonlyArray<{ role: string; permissions: readonly string[] }> = [
    {
      role: 'ADMIN',
      permissions: defaultPermissions.map((p) => p.code),
    },
    {
      role: 'SECURITY_OFFICER',
      permissions: [
        'SCHEMA_SCAN',
        'CLASSIFICATION_REVIEW',
        'POLICY_VIEW',
        'POLICY_MANAGE',
        'AUDIT_VIEW',
        'AUDIT_VERIFY',
      ],
    },
    {
      role: 'SUPPORT',
      permissions: ['POLICY_VIEW', 'QUERY_EXECUTE'],
    },
    {
      role: 'ANALYST',
      permissions: ['POLICY_VIEW', 'QUERY_EXECUTE'],
    },
    {
      role: 'AUDITOR',
      permissions: ['POLICY_VIEW', 'AUDIT_VIEW', 'AUDIT_VERIFY'],
    },
    {
      role: 'DEVELOPER',
      permissions: ['SCHEMA_SCAN', 'POLICY_VIEW', 'QUERY_EXECUTE'],
    },
  ];

  const insertRole = metadataDb.prepare<[string, string]>(
    `INSERT OR IGNORE INTO rbac_roles (name, description, is_system) VALUES (?, ?, 1)`
  );
  const insertPermission = metadataDb.prepare<[string, string, string]>(
    `INSERT OR IGNORE INTO rbac_permissions (code, description, category) VALUES (?, ?, ?)`
  );
  const findRoleId = metadataDb.prepare<[string], { id: number }>(
    `SELECT id FROM rbac_roles WHERE name = ? COLLATE NOCASE LIMIT 1`
  );
  const findPermissionId = metadataDb.prepare<[string], { id: number }>(
    `SELECT id FROM rbac_permissions WHERE code = ? COLLATE NOCASE LIMIT 1`
  );
  const linkRolePermission = metadataDb.prepare<[number, number, string]>(
    `INSERT OR IGNORE INTO rbac_role_permissions (role_id, permission_id, assigned_by) VALUES (?, ?, ?)`
  );

  const seedTx = metadataDb.transaction(() => {
    for (const role of defaultRoles) {
      insertRole.run(role.name, role.description);
    }
    for (const perm of defaultPermissions) {
      insertPermission.run(perm.code, perm.description, perm.category);
    }

    // Check one-time seed sentinel so custom admin removals of permissions/roles are respected after first init
    const seededSentinel = metadataDb
      .prepare<[string], { value: string }>(
        `SELECT value FROM system_metadata WHERE key = ? LIMIT 1`
      )
      .get('rbac_default_bindings_seeded');

    if (!seededSentinel) {
      for (const mapping of defaultRolePermissions) {
        const roleRow = findRoleId.get(mapping.role);
        if (!roleRow) continue;
        for (const permCode of mapping.permissions) {
          const permRow = findPermissionId.get(permCode);
          if (permRow) {
            linkRolePermission.run(roleRow.id, permRow.id, 'SYSTEM_SEED');
          }
        }
      }

      // Backfill ADMIN role for any existing Stage 6 is_admin=1 users
      const adminRoleRow = findRoleId.get('ADMIN');
      if (adminRoleRow) {
        metadataDb
          .prepare<[number]>(
            `INSERT OR IGNORE INTO rbac_user_roles (user_id, role_id, assigned_by)
             SELECT id, ?, 'STAGE7_MIGRATION'
             FROM auth_users
             WHERE is_admin = 1`
          )
          .run(adminRoleRow.id);
      }

      metadataDb
        .prepare<[string, string]>(
          `INSERT OR IGNORE INTO system_metadata (key, value) VALUES (?, ?)`
        )
        .run('rbac_default_bindings_seeded', 'true');
    }
  });

  seedTx();
}

function seedDefaultMaskingStrategies(metadataDb: Database.Database): void {
  const sentinel = metadataDb
    .prepare<[string], { value: string }>(`SELECT value FROM system_metadata WHERE key = ? LIMIT 1`)
    .get('policy_default_strategies_seeded');

  if (sentinel) {
    return;
  }

  const defaultStrategies: ReadonlyArray<{
    name: string;
    type: 'FULL_MASK' | 'PARTIAL_MASK' | 'LAST4' | 'FIRST4' | 'EMAIL_MASK' | 'CUSTOM_PATTERN';
    config: Record<string, unknown>;
    description: string;
  }> = [
    {
      name: 'SYS_FULL_MASK',
      type: 'FULL_MASK',
      config: { maskCharacter: 'X', preserveLength: true },
      description: 'Masks every character in the column value.',
    },
    {
      name: 'SYS_PARTIAL_2_2',
      type: 'PARTIAL_MASK',
      config: { visiblePrefix: 2, visibleSuffix: 2, maskCharacter: 'X' },
      description: 'Preserves first 2 and last 2 characters while masking the middle.',
    },
    {
      name: 'SYS_LAST4',
      type: 'LAST4',
      config: { maskCharacter: 'X' },
      description: 'Masks all leading characters and preserves the final 4 characters.',
    },
    {
      name: 'SYS_FIRST4',
      type: 'FIRST4',
      config: { maskCharacter: 'X' },
      description: 'Preserves the leading 4 characters and masks the remainder.',
    },
    {
      name: 'SYS_EMAIL_MASK',
      type: 'EMAIL_MASK',
      config: { maskCharacter: '*', maskCount: 3 },
      description: 'Masks the local part of an email address while retaining the domain.',
    },
    {
      name: 'SYS_CUSTOM_DIGITS_KEEP4',
      type: 'CUSTOM_PATTERN',
      config: {
        mode: 'KEEP_LAST_N_ALNUM',
        visibleCount: 4,
        maskCharacter: '*',
        preserveSeparators: true,
      },
      description:
        'Masks alphanumeric characters except the trailing 4 while preserving formatting separators.',
    },
  ];

  const insertStmt = metadataDb.prepare<[string, string, string, string]>(
    `INSERT OR IGNORE INTO masking_strategies (
      strategy_name,
      strategy_type,
      configuration_json,
      description,
      is_system,
      created_by
    ) VALUES (?, ?, ?, ?, 1, 'SYSTEM_SEED')`
  );

  const tx = metadataDb.transaction(() => {
    for (const s of defaultStrategies) {
      insertStmt.run(s.name, s.type, JSON.stringify(s.config), s.description);
    }
    metadataDb
      .prepare<[string, string]>(`INSERT OR IGNORE INTO system_metadata (key, value) VALUES (?, ?)`)
      .run('policy_default_strategies_seeded', 'true');
  });

  tx();
}

function seedAuditChainHead(metadataDb: Database.Database): void {
  const genesisHash = '0'.repeat(64);
  metadataDb
    .prepare<[string, string]>(
      `INSERT OR IGNORE INTO audit_chain_head (id, last_seq, last_event_hash, updated_at)
       VALUES (1, 0, ?, ?)`
    )
    .run(genesisHash, new Date().toISOString());
}
