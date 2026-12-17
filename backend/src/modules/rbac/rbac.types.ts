export type DefaultRbacRoleName =
  | 'ADMIN'
  | 'SECURITY_OFFICER'
  | 'SUPPORT'
  | 'ANALYST'
  | 'AUDITOR'
  | 'DEVELOPER';

export type DefaultRbacPermissionCode =
  | 'USER_MANAGE'
  | 'ROLE_MANAGE'
  | 'DATASOURCE_MANAGE'
  | 'SCHEMA_SCAN'
  | 'CLASSIFICATION_REVIEW'
  | 'POLICY_VIEW'
  | 'POLICY_MANAGE'
  | 'QUERY_EXECUTE'
  | 'AUDIT_VIEW'
  | 'AUDIT_VERIFY';

export interface RbacPermissionRecord {
  id: number;
  code: string;
  description: string;
  category: string;
  createdAt: string;
}

export interface RbacRoleRecord {
  id: number;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface UserRbacSummary {
  userId: number;
  username: string;
  roles: Array<{
    id: number;
    name: string;
    isSystem: boolean;
    assignedBy: string | null;
    assignedAt: string;
  }>;
  permissions: string[];
}

export interface RbacAuditEventRecord {
  id: number;
  eventType: string;
  actorUserId: number | null;
  actorUsername: string;
  targetType: string;
  targetId: number;
  targetName: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export type EvaluationMode = 'ALL' | 'ANY';

export interface PermissionEvaluationResult {
  allowed: boolean;
  reasonCode:
    | 'ALLOWED'
    | 'UNAUTHENTICATED_OR_INACTIVE'
    | 'MISSING_REQUIRED_PERMISSION'
    | 'MISSING_REQUIRED_ROLE'
    | 'EMPTY_REQUIREMENT_DENIED';
  roles: string[];
  permissions: string[];
}

export interface RbacActorContext {
  userId: number;
  username: string;
}
