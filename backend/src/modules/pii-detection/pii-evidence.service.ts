import {
  AggregatedEvidence,
  CandidateSignal,
  ColumnSchemaContext,
  DetectionMethod,
  SamplingStats,
} from './pii-detection.types';
import { matchesPiiRegex } from './pii-regex.service';
import { validatePiiCandidateValue } from './pii-validator.service';

export function aggregateColumnEvidence(
  column: ColumnSchemaContext,
  signal: CandidateSignal,
  sampledValues: readonly string[],
  samplingStats: SamplingStats
): AggregatedEvidence {
  let regexMatchCount = 0;
  let validatedMatchCount = 0;

  for (const value of sampledValues) {
    const regexMatched = matchesPiiRegex(signal.candidateType, value);
    if (regexMatched) {
      regexMatchCount += 1;
    }

    const validation = validatePiiCandidateValue(signal.candidateType, value);
    if (validation.isValid) {
      validatedMatchCount += 1;
    }
  }

  const sampleCount = samplingStats.sampleCount;
  const regexMatchRatio = sampleCount > 0 ? Number((regexMatchCount / sampleCount).toFixed(4)) : 0;
  const validatorSuccessRatio =
    sampleCount > 0 ? Number((validatedMatchCount / sampleCount).toFixed(4)) : 0;

  const detectionMethods: DetectionMethod[] = [];
  if (signal.nameSignalStrength !== 'NONE') {
    detectionMethods.push('COLUMN_NAME');
  }
  if (signal.compatibleDeclaredType) {
    detectionMethods.push('DECLARED_TYPE');
  }
  if (signal.relevantSchemaContext) {
    detectionMethods.push('SCHEMA_CONTEXT');
  }
  if (regexMatchCount > 0) {
    detectionMethods.push('REGEX');
  }
  if (validatedMatchCount > 0) {
    detectionMethods.push('VALIDATOR');
  }

  let limitations: string | null = null;
  if (signal.candidateType === 'PERSON_NAME' || signal.candidateType === 'ADDRESS') {
    limitations =
      'Deterministic heuristic only (no NER/ML model); confidence is capped and requires human review.';
  } else if (sampleCount === 0) {
    limitations = 'No non-null, non-empty sample values were available in bounded scan.';
  } else if (sampleCount < 10) {
    limitations = `Limited distinct sample size (${sampleCount} values); confidence reflects sampled evidence only.`;
  }

  return {
    tableName: column.tableName,
    columnName: column.columnName,
    candidatePiiType: signal.candidateType,
    sampleCount,
    regexMatchCount,
    validatedMatchCount,
    matchRatio: validatorSuccessRatio,
    detectionMethods,
    isGenericProbe: signal.isGenericProbe,
    evidenceSummary: {
      columnNameSignal: signal.nameSignalStrength !== 'NONE',
      nameSignalStrength: signal.nameSignalStrength,
      compatibleDeclaredType: signal.compatibleDeclaredType,
      relevantSchemaContext: signal.relevantSchemaContext,
      sampleCount,
      regexMatchCount,
      validatedMatchCount,
      regexMatchRatio,
      validatorSuccessRatio,
      samplingStrategy: 'BOUNDED_DISTINCT_SUBQUERY',
      coverageNote: `Evaluated up to ${samplingStats.sampleLimit} distinct non-empty values (not a full-table scan).`,
      limitations,
    },
  };
}
