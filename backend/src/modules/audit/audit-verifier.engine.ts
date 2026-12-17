import {
  computeAuditEventHash,
  isValidSha256Hex,
  normalizeAuditTimestamp,
} from './audit-hash.engine';
import {
  AUDIT_CHAIN_VERSION,
  AUDIT_GENESIS_HASH,
  AuditChainHeadRecord,
  AuditChainVerificationResult,
  AuditEventRecord,
} from './audit.types';

/**
 * Pure audit-chain verifier.
 *
 * Inspects an ordered sequence of audit_events alongside audit_chain_head without
 * modifying, repairing, or deleting any records:
 * 1. Handles empty chains vs truncated chains (head non-zero with 0 rows).
 * 2. Verifies event #1 starts at chainSeq === 1 and previousHash === AUDIT_GENESIS_HASH.
 * 3. Verifies monotonic sequence continuity (no gaps, duplicates, or reordered rows).
 * 4. Verifies every previousHash === preceding eventHash.
 * 5. Recomputes deterministic SHA-256 hash over canonical event fields.
 * 6. Verifies final event matches audit_chain_head.
 */
export function verifyAuditChainRecords(
  eventsOrderedByIdAsc: readonly AuditEventRecord[],
  chainHead: AuditChainHeadRecord | null,
  verifiedAt = new Date().toISOString()
): AuditChainVerificationResult {
  const safeVerifiedAt = normalizeAuditTimestamp(verifiedAt);
  const headSeq = chainHead?.lastSeq ?? 0;
  const headHash = chainHead?.lastEventHash ?? AUDIT_GENESIS_HASH;

  if (eventsOrderedByIdAsc.length === 0) {
    if (headSeq !== 0 || headHash !== AUDIT_GENESIS_HASH) {
      return {
        status: 'INVALID',
        totalEvents: 0,
        verifiedAt: safeVerifiedAt,
        chainVersion: AUDIT_CHAIN_VERSION,
        genesisHash: AUDIT_GENESIS_HASH,
        headSequence: headSeq,
        headHash,
        failureCategory: 'DELETED_OR_MISSING_EVENTS',
        firstInvalidEventId: null,
        firstInvalidChainSeq: headSeq,
        firstInvalidRowId: null,
        message:
          'Audit chain is invalid: audit_events is empty while audit_chain_head indicates prior committed events.',
      };
    }

    return {
      status: 'EMPTY',
      totalEvents: 0,
      verifiedAt: safeVerifiedAt,
      chainVersion: AUDIT_CHAIN_VERSION,
      genesisHash: AUDIT_GENESIS_HASH,
      headSequence: 0,
      headHash: AUDIT_GENESIS_HASH,
      message: 'Audit chain is empty (0 events committed).',
    };
  }

  let expectedSeq = 1;
  let expectedPreviousHash = AUDIT_GENESIS_HASH;

  for (let i = 0; i < eventsOrderedByIdAsc.length; i += 1) {
    const evt = eventsOrderedByIdAsc[i];

    // Check sequence continuity (detects deletions, gaps, duplicates, and reordering)
    if (evt.chainSeq !== expectedSeq) {
      const failureCategory =
        i === 0 && evt.chainSeq > 1
          ? 'DELETED_OR_MISSING_EVENTS'
          : evt.chainSeq < expectedSeq
            ? 'OUT_OF_ORDER_SEQUENCE'
            : 'SEQUENCE_GAP_OR_DUPLICATE';

      return {
        status: 'INVALID',
        totalEvents: eventsOrderedByIdAsc.length,
        verifiedAt: safeVerifiedAt,
        chainVersion: AUDIT_CHAIN_VERSION,
        genesisHash: AUDIT_GENESIS_HASH,
        headSequence: headSeq,
        headHash,
        failureCategory,
        firstInvalidEventId: evt.eventId,
        firstInvalidChainSeq: evt.chainSeq,
        firstInvalidRowId: evt.id,
        message: `Audit chain sequence anomaly detected at row id=${evt.id}: expected sequence ${expectedSeq}, found ${evt.chainSeq}.`,
      };
    }

    // Check previous_hash link (genesis for #1, preceding event_hash for > #1)
    if (evt.previousHash !== expectedPreviousHash) {
      return {
        status: 'INVALID',
        totalEvents: eventsOrderedByIdAsc.length,
        verifiedAt: safeVerifiedAt,
        chainVersion: AUDIT_CHAIN_VERSION,
        genesisHash: AUDIT_GENESIS_HASH,
        headSequence: headSeq,
        headHash,
        failureCategory: i === 0 ? 'INVALID_GENESIS_HASH' : 'BROKEN_PREVIOUS_HASH',
        firstInvalidEventId: evt.eventId,
        firstInvalidChainSeq: evt.chainSeq,
        firstInvalidRowId: evt.id,
        message:
          i === 0
            ? `Audit event #1 does not reference the expected genesis hash.`
            : `Broken previous_hash link detected at sequence ${evt.chainSeq}.`,
      };
    }

    if (!isValidSha256Hex(evt.eventHash)) {
      return {
        status: 'INVALID',
        totalEvents: eventsOrderedByIdAsc.length,
        verifiedAt: safeVerifiedAt,
        chainVersion: AUDIT_CHAIN_VERSION,
        genesisHash: AUDIT_GENESIS_HASH,
        headSequence: headSeq,
        headHash,
        failureCategory: 'INVALID_EVENT_HASH_FORMAT',
        firstInvalidEventId: evt.eventId,
        firstInvalidChainSeq: evt.chainSeq,
        firstInvalidRowId: evt.id,
        message: `Malformed event_hash at sequence ${evt.chainSeq}.`,
      };
    }

    let recomputedHash: string;
    try {
      recomputedHash = computeAuditEventHash({
        chainVersion: evt.chainVersion,
        chainSeq: evt.chainSeq,
        eventId: evt.eventId,
        actorUserId: evt.actorUserId,
        eventType: evt.eventType,
        action: evt.action,
        resourceType: evt.resourceType,
        resourceId: evt.resourceId,
        outcome: evt.outcome,
        reasonCode: evt.reasonCode,
        requestId: evt.requestId,
        sourceIp: evt.sourceIp,
        metadata: evt.metadata,
        createdAt: evt.createdAt,
        previousHash: evt.previousHash,
      });
    } catch {
      return {
        status: 'INVALID',
        totalEvents: eventsOrderedByIdAsc.length,
        verifiedAt: safeVerifiedAt,
        chainVersion: AUDIT_CHAIN_VERSION,
        genesisHash: AUDIT_GENESIS_HASH,
        headSequence: headSeq,
        headHash,
        failureCategory: 'EVENT_HASH_MISMATCH',
        firstInvalidEventId: evt.eventId,
        firstInvalidChainSeq: evt.chainSeq,
        firstInvalidRowId: evt.id,
        message: `Audit event at sequence ${evt.chainSeq} could not be canonically serialized.`,
      };
    }

    if (evt.eventHash !== recomputedHash) {
      return {
        status: 'INVALID',
        totalEvents: eventsOrderedByIdAsc.length,
        verifiedAt: safeVerifiedAt,
        chainVersion: AUDIT_CHAIN_VERSION,
        genesisHash: AUDIT_GENESIS_HASH,
        headSequence: headSeq,
        headHash,
        failureCategory: 'EVENT_HASH_MISMATCH',
        firstInvalidEventId: evt.eventId,
        firstInvalidChainSeq: evt.chainSeq,
        firstInvalidRowId: evt.id,
        message: `Event hash mismatch detected at sequence ${evt.chainSeq} (tampered payload or modified hash).`,
      };
    }

    expectedSeq += 1;
    expectedPreviousHash = evt.eventHash;
  }

  const finalEvent = eventsOrderedByIdAsc[eventsOrderedByIdAsc.length - 1];
  if (headSeq !== finalEvent.chainSeq || headHash !== finalEvent.eventHash) {
    return {
      status: 'INVALID',
      totalEvents: eventsOrderedByIdAsc.length,
      verifiedAt: safeVerifiedAt,
      chainVersion: AUDIT_CHAIN_VERSION,
      genesisHash: AUDIT_GENESIS_HASH,
      headSequence: headSeq,
      headHash,
      failureCategory: 'CHAIN_HEAD_MISMATCH',
      firstInvalidEventId: finalEvent.eventId,
      firstInvalidChainSeq: finalEvent.chainSeq,
      firstInvalidRowId: finalEvent.id,
      message: `Chain head mismatch: expected seq=${finalEvent.chainSeq}, head recorded seq=${headSeq}.`,
    };
  }

  return {
    status: 'VALID',
    totalEvents: eventsOrderedByIdAsc.length,
    verifiedAt: safeVerifiedAt,
    chainVersion: AUDIT_CHAIN_VERSION,
    genesisHash: AUDIT_GENESIS_HASH,
    headSequence: headSeq,
    headHash,
    message: `Verified ${eventsOrderedByIdAsc.length} chained audit event(s) cleanly.`,
  };
}
