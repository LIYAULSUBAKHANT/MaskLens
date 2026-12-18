import { getMetadataDatabase } from '../../config/database';
import { recordCriticalAuditEvent } from '../audit/audit.service';
import {
  ClassificationCategory,
  ClassificationReviewStatus,
} from '../classification/classification.types';
import {
  AccessType,
  MaskingPolicyRecord,
  MaskingStrategyRecord,
  MaskingStrategyType,
  PolicyAuditEventRecord,
  PolicyColumnContext,
  PolicyRoleRef,
  PolicyStatus,
  PolicyVersionRecord,
} from './policy.types';

interface MaskingStrategyRow {
  id: number;
  strategy_name: string;
  strategy_type: MaskingStrategyType;
  configuration_json: string;
  description: string;
  is_system: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface MaskingPolicyJoinRow {
  id: number;
  policy_name: string;
  description: string;
  role_id: number;
  role_name: string;
  column_classification_id: number;
  connection_id: string;
  schema_name: string;
  table_name: string;
  column_name: string;
  access_type: AccessType;
  masking_strategy_id: number | null;
  policy_status: PolicyStatus;
  priority: number;
  version: number;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  strategy_name: string | null;
  strategy_type: MaskingStrategyType | null;
  strategy_config_json: string | null;
  strategy_description: string | null;
  strategy_is_system: number | null;
  strategy_created_by: string | null;
  strategy_created_at: string | null;
  strategy_updated_at: string | null;
}

interface PolicyVersionRow {
  id: number;
  policy_id: number;
  version_number: number;
  previous_configuration: string | null;
  new_configuration: string;
  changed_by: string;
  change_reason: string;
  created_at: string;
}

interface PolicyAuditRow {
  id: number;
  actor_id: number | null;
  actor_username: string;
  action: string;
  policy_id: number | null;
  resource_type: string;
  resource_id: number | null;
  event_data: string;
  created_at: string;
}

interface ColumnClassificationLookupRow {
  id: number;
  connection_id: string;
  schema_name: string;
  table_name: string;
  column_name: string;
  current_classification: ClassificationCategory;
  review_status: ClassificationReviewStatus;
  is_quarantined: number;
}

function safeParseJsonObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function mapStrategyRow(row: MaskingStrategyRow): MaskingStrategyRecord {
  return {
    id: row.id,
    strategyName: row.strategy_name,
    strategyType: row.strategy_type,
    configuration: safeParseJsonObject(row.configuration_json),
    description: row.description,
    isSystem: row.is_system === 1,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPolicyRow(row: MaskingPolicyJoinRow): MaskingPolicyRecord {
  const strategy: MaskingStrategyRecord | null =
    row.masking_strategy_id !== null &&
    row.strategy_name !== null &&
    row.strategy_type !== null
      ? {
          id: row.masking_strategy_id,
          strategyName: row.strategy_name,
          strategyType: row.strategy_type,
          configuration: safeParseJsonObject(row.strategy_config_json),
          description: row.strategy_description ?? '',
          isSystem: row.strategy_is_system === 1,
          createdBy: row.strategy_created_by ?? '',
          createdAt: row.strategy_created_at ?? '',
          updatedAt: row.strategy_updated_at ?? '',
        }
      : null;

  return {
    id: row.id,
    policyName: row.policy_name,
    description: row.description,
    roleId: row.role_id,
    roleName: row.role_name,
    columnClassificationId: row.column_classification_id,
    connectionId: row.connection_id,
    schemaName: row.schema_name,
    tableName: row.table_name,
    columnName: row.column_name,
    accessType: row.access_type,
    maskingStrategyId: row.masking_strategy_id,
    maskingStrategy: strategy,
    policyStatus: row.policy_status,
    priority: row.priority,
    version: row.version,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const POLICY_SELECT_BASE = `
  SELECT
    p.*,
    r.name AS role_name,
    c.connection_id,
    c.schema_name,
    c.table_name,
    c.column_name,
    s.strategy_name,
    s.strategy_type,
    s.configuration_json AS strategy_config_json,
    s.description AS strategy_description,
    s.is_system AS strategy_is_system,
    s.created_by AS strategy_created_by,
    s.created_at AS strategy_created_at,
    s.updated_at AS strategy_updated_at
  FROM masking_policies p
  INNER JOIN rbac_roles r ON r.id = p.role_id
  INNER JOIN column_classifications c ON c.id = p.column_classification_id
  LEFT JOIN masking_strategies s ON s.id = p.masking_strategy_id
`;

export function toPolicySnapshot(policy: MaskingPolicyRecord): Record<string, unknown> {
  return {
    id: policy.id,
    policyName: policy.policyName,
    description: policy.description,
    roleId: policy.roleId,
    roleName: policy.roleName,
    columnClassificationId: policy.columnClassificationId,
    tableName: policy.tableName,
    columnName: policy.columnName,
    accessType: policy.accessType,
    maskingStrategyId: policy.maskingStrategyId,
    policyStatus: policy.policyStatus,
    priority: policy.priority,
    version: policy.version,
  };
}

function insertPolicyAuditEvent(params: {
  actorId: number | null;
  actorUsername: string;
  action: string;
  policyId: number | null;
  resourceType: 'POLICY' | 'STRATEGY' | 'EVALUATION';
  resourceId: number | null;
  eventData: Record<string, unknown>;
}): void {
  const db = getMetadataDatabase();
  db.prepare<[number | null, string, string, number | null, string, number | null, string]>(
    `INSERT INTO policy_audit_events (
      actor_id,
      actor_username,
      action,
      policy_id,
      resource_type,
      resource_id,
      event_data
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.actorId,
    params.actorUsername,
    params.action,
    params.policyId,
    params.resourceType,
    params.resourceId,
    JSON.stringify(params.eventData)
  );

  recordCriticalAuditEvent({
    actorUserId: params.actorId,
    eventType: 'POLICY',
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId !== null ? String(params.resourceId) : null,
    outcome: 'SUCCESS',
    metadata: params.eventData,
  });
}

export function findAllStrategies(): MaskingStrategyRecord[] {
  const db = getMetadataDatabase();
  const rows = db
    .prepare<[], MaskingStrategyRow>(
      'SELECT * FROM masking_strategies ORDER BY is_system DESC, strategy_name ASC'
    )
    .all();
  return rows.map(mapStrategyRow);
}

export function findStrategyById(id: number): MaskingStrategyRecord | null {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[number], MaskingStrategyRow>('SELECT * FROM masking_strategies WHERE id = ? LIMIT 1')
    .get(id);
  return row ? mapStrategyRow(row) : null;
}

export function findStrategyByName(name: string): MaskingStrategyRecord | null {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[string], MaskingStrategyRow>(
      'SELECT * FROM masking_strategies WHERE strategy_name = ? COLLATE NOCASE LIMIT 1'
    )
    .get(name.trim());
  return row ? mapStrategyRow(row) : null;
}

export function createStrategyTransaction(params: {
  strategyName: string;
  strategyType: MaskingStrategyType;
  configuration: Record<string, unknown>;
  description: string;
  actorId: number;
  actorUsername: string;
}): MaskingStrategyRecord {
  const db = getMetadataDatabase();
  const tx = db.transaction((): number => {
    const res = db
      .prepare<[string, string, string, string, string]>(
        `INSERT INTO masking_strategies (
          strategy_name,
          strategy_type,
          configuration_json,
          description,
          is_system,
          created_by
        ) VALUES (?, ?, ?, ?, 0, ?)`
      )
      .run(
        params.strategyName,
        params.strategyType,
        JSON.stringify(params.configuration),
        params.description,
        params.actorUsername
      );

    const strategyId = Number(res.lastInsertRowid);
    insertPolicyAuditEvent({
      actorId: params.actorId,
      actorUsername: params.actorUsername,
      action: 'STRATEGY_CREATED',
      policyId: null,
      resourceType: 'STRATEGY',
      resourceId: strategyId,
      eventData: {
        strategyName: params.strategyName,
        strategyType: params.strategyType,
      },
    });
    return strategyId;
  });

  const id = tx();
  const created = findStrategyById(id);
  if (!created) {
    throw new Error('Failed to load newly created masking strategy.');
  }
  return created;
}

export function updateStrategyTransaction(params: {
  strategyId: number;
  strategyName: string;
  configuration: Record<string, unknown>;
  description: string;
  actorId: number;
  actorUsername: string;
}): MaskingStrategyRecord {
  const db = getMetadataDatabase();
  const tx = db.transaction(() => {
    db.prepare<[string, string, string, number]>(
      `UPDATE masking_strategies
       SET strategy_name = ?,
           configuration_json = ?,
           description = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      params.strategyName,
      JSON.stringify(params.configuration),
      params.description,
      params.strategyId
    );

    insertPolicyAuditEvent({
      actorId: params.actorId,
      actorUsername: params.actorUsername,
      action: 'STRATEGY_UPDATED',
      policyId: null,
      resourceType: 'STRATEGY',
      resourceId: params.strategyId,
      eventData: {
        strategyName: params.strategyName,
      },
    });
  });

  tx();
  const updated = findStrategyById(params.strategyId);
  if (!updated) {
    throw new Error('Failed to load updated masking strategy.');
  }
  return updated;
}

export function findPolicies(filter: {
  connectionId?: string;
  roleId?: number;
  columnClassificationId?: number;
  policyStatus?: PolicyStatus;
  accessType?: AccessType;
  tableName?: string;
}): MaskingPolicyRecord[] {
  const db = getMetadataDatabase();
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filter.connectionId) {
    clauses.push('c.connection_id = ? COLLATE NOCASE');
    params.push(filter.connectionId);
  }
  if (filter.roleId !== undefined) {
    clauses.push('p.role_id = ?');
    params.push(filter.roleId);
  }
  if (filter.columnClassificationId !== undefined) {
    clauses.push('p.column_classification_id = ?');
    params.push(filter.columnClassificationId);
  }
  if (filter.policyStatus) {
    clauses.push('p.policy_status = ?');
    params.push(filter.policyStatus);
  }
  if (filter.accessType) {
    clauses.push('p.access_type = ?');
    params.push(filter.accessType);
  }
  if (filter.tableName) {
    clauses.push('LOWER(c.table_name) = LOWER(?)');
    params.push(filter.tableName);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare<Array<string | number>, MaskingPolicyJoinRow>(
      `${POLICY_SELECT_BASE} ${whereSql} ORDER BY p.priority DESC, p.id ASC`
    )
    .all(...params);

  return rows.map(mapPolicyRow);
}

export function findPolicyById(id: number): MaskingPolicyRecord | null {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[number], MaskingPolicyJoinRow>(`${POLICY_SELECT_BASE} WHERE p.id = ? LIMIT 1`)
    .get(id);
  return row ? mapPolicyRow(row) : null;
}

export function findPolicyByName(policyName: string): MaskingPolicyRecord | null {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[string], MaskingPolicyJoinRow>(
      `${POLICY_SELECT_BASE} WHERE p.policy_name = ? COLLATE NOCASE LIMIT 1`
    )
    .get(policyName.trim());
  return row ? mapPolicyRow(row) : null;
}

export function findConflictingActivePolicy(
  roleId: number,
  columnClassificationId: number,
  excludePolicyId?: number
): MaskingPolicyRecord | null {
  const db = getMetadataDatabase();
  const row =
    excludePolicyId !== undefined
      ? db
          .prepare<[number, number, number], MaskingPolicyJoinRow>(
            `${POLICY_SELECT_BASE}
             WHERE p.role_id = ?
               AND p.column_classification_id = ?
               AND p.policy_status = 'ACTIVE'
               AND p.id <> ?
             LIMIT 1`
          )
          .get(roleId, columnClassificationId, excludePolicyId)
      : db
          .prepare<[number, number], MaskingPolicyJoinRow>(
            `${POLICY_SELECT_BASE}
             WHERE p.role_id = ?
               AND p.column_classification_id = ?
               AND p.policy_status = 'ACTIVE'
             LIMIT 1`
          )
          .get(roleId, columnClassificationId);
  return row ? mapPolicyRow(row) : null;
}

export function findColumnContextById(id: number): PolicyColumnContext | null {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[number], ColumnClassificationLookupRow>(
      `SELECT id, connection_id, schema_name, table_name, column_name, current_classification, review_status, is_quarantined
       FROM column_classifications
       WHERE id = ?
       LIMIT 1`
    )
    .get(id);

  if (!row) return null;
  return {
    id: row.id,
    connectionId: row.connection_id,
    schemaName: row.schema_name,
    tableName: row.table_name,
    columnName: row.column_name,
    currentClassification: row.current_classification,
    reviewStatus: row.review_status,
    isQuarantined: row.is_quarantined === 1,
  };
}

export function findColumnContextByIdentity(params: {
  sourceId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
}): PolicyColumnContext | null {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[string, string, string, string], ColumnClassificationLookupRow>(
      `SELECT id, connection_id, schema_name, table_name, column_name, current_classification, review_status, is_quarantined
       FROM column_classifications
       WHERE connection_id = ? COLLATE NOCASE
         AND schema_name = ? COLLATE NOCASE
         AND table_name = ? COLLATE NOCASE
         AND column_name = ? COLLATE NOCASE
       LIMIT 1`
    )
    .get(params.sourceId, params.schemaName, params.tableName, params.columnName);

  if (!row) return null;
  return {
    id: row.id,
    connectionId: row.connection_id,
    schemaName: row.schema_name,
    tableName: row.table_name,
    columnName: row.column_name,
    currentClassification: row.current_classification,
    reviewStatus: row.review_status,
    isQuarantined: row.is_quarantined === 1,
  };
}

export function findEffectiveRolesForUser(userId: number): PolicyRoleRef[] {
  const db = getMetadataDatabase();
  return db
    .prepare<[number], PolicyRoleRef>(
      `SELECT r.id, r.name
       FROM rbac_roles r
       INNER JOIN rbac_user_roles ur ON ur.role_id = r.id
       WHERE ur.user_id = ?
       ORDER BY r.name ASC`
    )
    .all(userId);
}

export function createPolicyTransaction(params: {
  policyName: string;
  description: string;
  roleId: number;
  columnClassificationId: number;
  accessType: AccessType;
  maskingStrategyId: number | null;
  policyStatus: PolicyStatus;
  priority: number;
  changeReason: string;
  actorId: number;
  actorUsername: string;
}): MaskingPolicyRecord {
  const db = getMetadataDatabase();
  const tx = db.transaction((): number => {
    const res = db
      .prepare<
        [
          string,
          string,
          number,
          number,
          string,
          number | null,
          string,
          number,
          string,
          string,
        ]
      >(
        `INSERT INTO masking_policies (
          policy_name,
          description,
          role_id,
          column_classification_id,
          access_type,
          masking_strategy_id,
          policy_status,
          priority,
          version,
          created_by,
          updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        params.policyName,
        params.description,
        params.roleId,
        params.columnClassificationId,
        params.accessType,
        params.maskingStrategyId,
        params.policyStatus,
        params.priority,
        params.actorUsername,
        params.actorUsername
      );

    const policyId = Number(res.lastInsertRowid);
    const created = findPolicyById(policyId);
    if (!created) {
      throw new Error('Failed to load newly created policy.');
    }

    const snapshot = toPolicySnapshot(created);
    db.prepare<[number, number, null, string, string, string]>(
      `INSERT INTO policy_versions (
        policy_id,
        version_number,
        previous_configuration,
        new_configuration,
        changed_by,
        change_reason
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      policyId,
      1,
      null,
      JSON.stringify(snapshot),
      params.actorUsername,
      params.changeReason
    );

    insertPolicyAuditEvent({
      actorId: params.actorId,
      actorUsername: params.actorUsername,
      action: 'POLICY_CREATED',
      policyId,
      resourceType: 'POLICY',
      resourceId: policyId,
      eventData: {
        policyName: params.policyName,
        accessType: params.accessType,
        policyStatus: params.policyStatus,
        version: 1,
        changeReason: params.changeReason,
      },
    });

    return policyId;
  });

  const policyId = tx();
  const record = findPolicyById(policyId);
  if (!record) {
    throw new Error('Failed to load newly created policy.');
  }
  return record;
}

export function updatePolicyTransaction(params: {
  policyId: number;
  previousPolicy: MaskingPolicyRecord;
  policyName: string;
  description: string;
  accessType: AccessType;
  maskingStrategyId: number | null;
  priority: number;
  changeReason: string;
  actorId: number;
  actorUsername: string;
}): MaskingPolicyRecord {
  const db = getMetadataDatabase();
  const nextVersion = params.previousPolicy.version + 1;
  const previousSnapshot = toPolicySnapshot(params.previousPolicy);

  const tx = db.transaction(() => {
    db.prepare<[string, string, string, number | null, number, number, string, number]>(
      `UPDATE masking_policies
       SET policy_name = ?,
           description = ?,
           access_type = ?,
           masking_strategy_id = ?,
           priority = ?,
           version = ?,
           updated_by = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      params.policyName,
      params.description,
      params.accessType,
      params.maskingStrategyId,
      params.priority,
      nextVersion,
      params.actorUsername,
      params.policyId
    );

    const updated = findPolicyById(params.policyId);
    if (!updated) {
      throw new Error('Failed to reload updated policy.');
    }

    db.prepare<[number, number, string, string, string, string]>(
      `INSERT INTO policy_versions (
        policy_id,
        version_number,
        previous_configuration,
        new_configuration,
        changed_by,
        change_reason
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      params.policyId,
      nextVersion,
      JSON.stringify(previousSnapshot),
      JSON.stringify(toPolicySnapshot(updated)),
      params.actorUsername,
      params.changeReason
    );

    insertPolicyAuditEvent({
      actorId: params.actorId,
      actorUsername: params.actorUsername,
      action: 'POLICY_UPDATED',
      policyId: params.policyId,
      resourceType: 'POLICY',
      resourceId: params.policyId,
      eventData: {
        previousVersion: params.previousPolicy.version,
        newVersion: nextVersion,
        accessType: params.accessType,
        changeReason: params.changeReason,
      },
    });
  });

  tx();
  const record = findPolicyById(params.policyId);
  if (!record) {
    throw new Error('Failed to reload updated policy.');
  }
  return record;
}

export function changePolicyStatusTransaction(params: {
  policyId: number;
  previousPolicy: MaskingPolicyRecord;
  nextStatus: 'ACTIVE' | 'DISABLED';
  action: 'POLICY_ACTIVATED' | 'POLICY_DEACTIVATED';
  changeReason: string;
  actorId: number;
  actorUsername: string;
}): MaskingPolicyRecord {
  const db = getMetadataDatabase();
  const nextVersion = params.previousPolicy.version + 1;
  const previousSnapshot = toPolicySnapshot(params.previousPolicy);

  const tx = db.transaction(() => {
    db.prepare<[string, number, string, number]>(
      `UPDATE masking_policies
       SET policy_status = ?,
           version = ?,
           updated_by = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(params.nextStatus, nextVersion, params.actorUsername, params.policyId);

    const updated = findPolicyById(params.policyId);
    if (!updated) {
      throw new Error('Failed to reload policy after status change.');
    }

    db.prepare<[number, number, string, string, string, string]>(
      `INSERT INTO policy_versions (
        policy_id,
        version_number,
        previous_configuration,
        new_configuration,
        changed_by,
        change_reason
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      params.policyId,
      nextVersion,
      JSON.stringify(previousSnapshot),
      JSON.stringify(toPolicySnapshot(updated)),
      params.actorUsername,
      params.changeReason
    );

    insertPolicyAuditEvent({
      actorId: params.actorId,
      actorUsername: params.actorUsername,
      action: params.action,
      policyId: params.policyId,
      resourceType: 'POLICY',
      resourceId: params.policyId,
      eventData: {
        previousStatus: params.previousPolicy.policyStatus,
        newStatus: params.nextStatus,
        version: nextVersion,
        changeReason: params.changeReason,
      },
    });
  });

  tx();
  const record = findPolicyById(params.policyId);
  if (!record) {
    throw new Error('Failed to reload policy after status change.');
  }
  return record;
}

export function findPolicyVersions(policyId: number): PolicyVersionRecord[] {
  const db = getMetadataDatabase();
  const rows = db
    .prepare<[number], PolicyVersionRow>(
      `SELECT * FROM policy_versions WHERE policy_id = ? ORDER BY version_number DESC`
    )
    .all(policyId);

  return rows.map((row) => ({
    id: row.id,
    policyId: row.policy_id,
    versionNumber: row.version_number,
    previousConfiguration: row.previous_configuration
      ? safeParseJsonObject(row.previous_configuration)
      : null,
    newConfiguration: safeParseJsonObject(row.new_configuration),
    changedBy: row.changed_by,
    changeReason: row.change_reason,
    createdAt: row.created_at,
  }));
}

export function findPolicyAuditEvents(limit = 100): PolicyAuditEventRecord[] {
  const db = getMetadataDatabase();
  const rows = db
    .prepare<[number], PolicyAuditRow>(
      'SELECT * FROM policy_audit_events ORDER BY id DESC LIMIT ?'
    )
    .all(limit);

  return rows.map((row) => ({
    id: row.id,
    actorId: row.actor_id,
    actorUsername: row.actor_username,
    action: row.action,
    policyId: row.policy_id,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    eventData: safeParseJsonObject(row.event_data),
    createdAt: row.created_at,
  }));
}

/**
 * Automatically disables active ALLOW or MASK policies when a column experiences schema drift
 * and re-enters quarantine, recording an immutable version snapshot and audit event.
 */
export function disablePermissivePoliciesOnDrift(
  columnClassificationId: number,
  reason: string
): number {
  const db = getMetadataDatabase();
  const activePermissive = db
    .prepare<[number], MaskingPolicyJoinRow>(
      `${POLICY_SELECT_BASE}
       WHERE p.column_classification_id = ?
         AND p.policy_status = 'ACTIVE'
         AND p.access_type IN ('ALLOW', 'MASK')`
    )
    .all(columnClassificationId);

  if (activePermissive.length === 0) {
    return 0;
  }

  for (const row of activePermissive) {
    const prevPolicy = mapPolicyRow(row);
    const nextVersion = prevPolicy.version + 1;

    db.prepare<[number, number]>(
      `UPDATE masking_policies
       SET policy_status = 'DISABLED',
           version = ?,
           updated_by = 'SYSTEM_SCHEMA_DRIFT',
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextVersion, prevPolicy.id);

    const updated = findPolicyById(prevPolicy.id);
    if (updated) {
      db.prepare<[number, number, string, string, string, string]>(
        `INSERT INTO policy_versions (
          policy_id,
          version_number,
          previous_configuration,
          new_configuration,
          changed_by,
          change_reason
        ) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        prevPolicy.id,
        nextVersion,
        JSON.stringify(toPolicySnapshot(prevPolicy)),
        JSON.stringify(toPolicySnapshot(updated)),
        'SYSTEM_SCHEMA_DRIFT',
        reason
      );
    }

    insertPolicyAuditEvent({
      actorId: null,
      actorUsername: 'SYSTEM_SCHEMA_DRIFT',
      action: 'POLICY_DRIFT_DISABLED',
      policyId: prevPolicy.id,
      resourceType: 'POLICY',
      resourceId: prevPolicy.id,
      eventData: {
        columnClassificationId,
        previousStatus: 'ACTIVE',
        newStatus: 'DISABLED',
        version: nextVersion,
        reason,
      },
    });
  }

  return activePermissive.length;
}
