import {
  AggregatedEvidence,
  CandidatePiiType,
  ConfidenceEvaluation,
  ConfidenceLevel,
} from './pii-detection.types';

export interface ConfidenceWeightsConfig {
  strongNameMatch: number;
  moderateNameMatch: number;
  compatibleDeclaredType: number;
  regexMatchRatio: number;
  validatorSuccessRatio: number;
  sufficientSample: number;
  schemaContext: number;
}

export const DEFAULT_CONFIDENCE_WEIGHTS: ConfidenceWeightsConfig = {
  strongNameMatch: 25,
  moderateNameMatch: 15,
  compatibleDeclaredType: 10,
  regexMatchRatio: 15,
  validatorSuccessRatio: 35,
  sufficientSample: 10,
  schemaContext: 5,
};

const CHECKSUM_VALIDATED_TYPES = new Set<CandidatePiiType>(['AADHAAR', 'CARD_NUMBER']);
const HEURISTIC_TEXT_TYPES = new Set<CandidatePiiType>(['PERSON_NAME', 'ADDRESS']);
const INTERNAL_IDENTIFIER_TYPES = new Set<CandidatePiiType>([
  'CUSTOMER_IDENTIFIER',
  'ACCOUNT_IDENTIFIER',
]);

export function toConfidenceLevel(score: number): ConfidenceLevel {
  if (score >= 85) {
    return 'HIGH';
  }
  if (score >= 60) {
    return 'MEDIUM';
  }
  return 'LOW';
}

export function evaluateConfidenceScore(
  evidence: AggregatedEvidence,
  weights: ConfidenceWeightsConfig = DEFAULT_CONFIDENCE_WEIGHTS
): ConfidenceEvaluation {
  const { evidenceSummary, candidatePiiType, sampleCount, validatedMatchCount } = evidence;

  const nameWeight =
    evidenceSummary.nameSignalStrength === 'STRONG'
      ? weights.strongNameMatch
      : evidenceSummary.nameSignalStrength === 'MODERATE'
        ? weights.moderateNameMatch
        : 0;

  const declaredTypeWeight = evidenceSummary.compatibleDeclaredType
    ? weights.compatibleDeclaredType
    : 0;

  // Validator carries higher weight than regex; regex contribution is proportional to ratio
  const regexWeight =
    sampleCount > 0 ? Math.round(evidenceSummary.regexMatchRatio * weights.regexMatchRatio) : 0;

  const validatorWeight =
    sampleCount > 0
      ? Math.round(evidenceSummary.validatorSuccessRatio * weights.validatorSuccessRatio)
      : 0;

  const sampleSufficiencyWeight =
    sampleCount >= 20
      ? weights.sufficientSample
      : sampleCount >= 5
        ? Math.round(weights.sufficientSample * 0.6)
        : sampleCount >= 1
          ? Math.round(weights.sufficientSample * 0.3)
          : 0;

  const contextWeight = evidenceSummary.relevantSchemaContext ? weights.schemaContext : 0;

  let rawScore =
    nameWeight +
    declaredTypeWeight +
    regexWeight +
    validatorWeight +
    sampleSufficiencyWeight +
    contextWeight;

  let capApplied: string | null = null;

  // Safety caps: never assign HIGH confidence from column name alone without validated samples
  if (sampleCount === 0 || validatedMatchCount === 0) {
    if (rawScore > 45) {
      rawScore = 45;
      capApplied = 'NO_VALIDATED_SAMPLES_CAP_45';
    }
  } else if (
    CHECKSUM_VALIDATED_TYPES.has(candidatePiiType) &&
    evidenceSummary.validatorSuccessRatio < 0.5
  ) {
    if (rawScore > 55) {
      rawScore = 55;
      capApplied = 'CHECKSUM_RATIO_BELOW_50_PCT_CAP_55';
    }
  } else if (HEURISTIC_TEXT_TYPES.has(candidatePiiType)) {
    if (rawScore > 78) {
      rawScore = 78;
      capApplied = 'HEURISTIC_TEXT_CAP_78';
    }
  } else if (INTERNAL_IDENTIFIER_TYPES.has(candidatePiiType)) {
    if (rawScore > 80) {
      rawScore = 80;
      capApplied = 'INTERNAL_IDENTIFIER_CAP_80';
    }
  } else if (sampleCount < 5 && rawScore > 75) {
    rawScore = 75;
    capApplied = 'LOW_SAMPLE_COUNT_CAP_75';
  }

  const normalizedScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  return {
    confidenceScore: normalizedScore,
    confidenceLevel: toConfidenceLevel(normalizedScore),
    scoreBreakdown: {
      nameWeight,
      declaredTypeWeight,
      regexWeight,
      validatorWeight,
      sampleSufficiencyWeight,
      contextWeight,
      capApplied,
    },
  };
}
