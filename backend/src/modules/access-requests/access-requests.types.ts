export const ACCESS_REQUEST_LIMITS = {
  MIN_DURATION_MINUTES: 5,
  MAX_DURATION_MINUTES: 1440,
  MIN_JUSTIFICATION_LEN: 5,
  MAX_JUSTIFICATION_LEN: 500,
  MIN_REASON_LEN: 3,
  MAX_REASON_LEN: 500,
} as const;

export type AccessRequestStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'REVOKED';

export type RequestedAccessLevel = 'ALLOW' | 'MASK';
export type TemporaryGrantStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

export interface AccessRequestRecord {
  id: number;
  requesterUserId: number;
  resourceType: 'COLUMN';
  connectionId: string;
  sourceId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  columnClassificationId: number;
  requestedAccessLevel: RequestedAccessLevel;
  justification: string;
  supportingContext: string | null;
  requestedDurationMinutes: number;
  status: AccessRequestStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AccessRequestDecisionRecord {
  id: number;
  accessRequestId: number;
  approverUserId: number;
  decision: 'APPROVED' | 'REJECTED';
  approvalReason: string;
  approvedScope: Record<string, unknown>;
  decidedAt: string;
}

export interface TemporaryAccessGrantRecord {
  id: number;
  accessRequestId: number;
  userId: number;
  columnClassificationId: number;
  resourceScope: Record<string, unknown>;
  accessLevel: RequestedAccessLevel;
  grantedBy: number;
  startsAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: number | null;
  revocationReason: string | null;
  status: TemporaryGrantStatus;
  createdAt: string;
}

export interface AccessRequestDetail {
  request: AccessRequestRecord;
  decision: AccessRequestDecisionRecord | null;
  grant: TemporaryAccessGrantRecord | null;
}

export interface AccessRequestActor {
  userId: number;
  username: string;
  requestId?: string | null;
  sourceIp?: string | null;
}
