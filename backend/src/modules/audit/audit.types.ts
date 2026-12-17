export const AUDIT_CHAIN_VERSION = '1.0';
export const AUDIT_GENESIS_HASH = '0'.repeat(64);

export type AuditOutcome =
  | 'SUCCESS'
  | 'FAILURE'
  | 'REJECTED'
  | 'ALLOW'
  | 'DENY'
  | 'VALID'
  | 'INVALID'
  | 'EMPTY';

export type AuditEventType =
  | 'AUTH'
  | 'RBAC'
  | 'CLASSIFICATION'
  | 'POLICY'
  | 'QUERY'
  | 'INFERENCE_PROTECTION'
  | 'AUDIT';

export interface AppendAuditEventInput {
  actorUserId?: number | null;
  eventType: AuditEventType;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: AuditOutcome;
  reasonCode?: string | null;
  requestId?: string | null;
  sourceIp?: string | null;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

export interface AuditEventRecord {
  id: number;
  chainSeq: number;
  eventId: string;
  actorUserId: number | null;
  eventType: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: AuditOutcome;
  reasonCode: string | null;
  requestId: string | null;
  sourceIp: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  previousHash: string;
  eventHash: string;
  chainVersion: string;
}

export interface AuditChainHeadRecord {
  id: number;
  lastSeq: number;
  lastEventHash: string;
  updatedAt: string;
}

export type AuditVerificationStatus = 'VALID' | 'INVALID' | 'EMPTY';

export type AuditVerificationFailureCategory =
  | 'DELETED_OR_MISSING_EVENTS'
  | 'INVALID_GENESIS_HASH'
  | 'SEQUENCE_GAP_OR_DUPLICATE'
  | 'OUT_OF_ORDER_SEQUENCE'
  | 'BROKEN_PREVIOUS_HASH'
  | 'INVALID_EVENT_HASH_FORMAT'
  | 'EVENT_HASH_MISMATCH'
  | 'CHAIN_HEAD_MISMATCH';

export interface AuditChainVerificationResult {
  status: AuditVerificationStatus;
  totalEvents: number;
  verifiedAt: string;
  chainVersion: string;
  genesisHash: string;
  headSequence: number;
  headHash: string;
  failureCategory?: AuditVerificationFailureCategory;
  firstInvalidEventId?: string | null;
  firstInvalidChainSeq?: number | null;
  firstInvalidRowId?: number | null;
  message: string;
}

export interface AuditEventsFilter {
  eventType?: string;
  action?: string;
  actorUserId?: number;
  outcome?: AuditOutcome;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}
