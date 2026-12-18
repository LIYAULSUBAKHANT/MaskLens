"""Local spaCy NER + EntityRuler + deterministic validator redaction engine."""

from __future__ import annotations

import os
import re
import time
from dataclasses import dataclass
from typing import Literal

import spacy
from spacy.language import Language

from app.validators import (
    validate_aadhaar_verhoeff,
    validate_card_luhn,
    validate_email,
    validate_ifsc,
    validate_pan,
    validate_phone_in,
)

DEFAULT_SPACY_MODEL = os.getenv("MASKLENS_SPACY_MODEL", "en_core_web_sm")
SUPPORTED_SPACY_LABELS = frozenset({"PERSON", "ORG", "GPE", "LOC", "DATE"})
STRUCTURED_RULER_LABELS = frozenset({"PAN", "IFSC", "EMAIL", "PHONE"})

# Candidate regex extractors for multi-token digit sequences validated via checksums
AADHAAR_CANDIDATE_RE = re.compile(r"(?<!\d)[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?!\d)")
CARD_CANDIDATE_RE = re.compile(r"(?<!\d)(?:\d[\s-]?){13,19}(?<!\s)(?<!-)(?!\d)")
EMAIL_CANDIDATE_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PHONE_CANDIDATE_RE = re.compile(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)")
PAN_CANDIDATE_RE = re.compile(r"\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b")
IFSC_CANDIDATE_RE = re.compile(r"\b[A-Za-z]{4}0[A-Za-z0-9]{6}\b")

# Banking field-label acronyms that statistical English NER frequently misclassifies as ORG.
# Actual identifier values (e.g., ABCDE1234F, SBIN0001234) are detected by EntityRuler/validators.
NON_ORG_BANKING_ACRONYMS = frozenset(
    {
        "PAN",
        "IFSC",
        "KYC",
        "CKYC",
        "CVV",
        "CVC",
        "PIN",
        "OTP",
        "DOB",
        "GST",
        "GSTIN",
        "TAN",
        "UPI",
        "UTR",
        "NEFT",
        "RTGS",
        "IMPS",
        "MICR",
        "CIF",
        "EMI",
        "NRI",
        "UID",
        "UIDAI",
        "AADHAAR",
        "AADHAR",
        "PII",
    }
)

# Generic contextual person-name pattern after explicit banking role labels (never hardcodes names).
CONTEXTUAL_PERSON_RE = re.compile(
    r"(?i:\b(?:customer|applicant|beneficiary|account\s+holder|card\s+holder|holder|borrower|nominee|payee|name))\s*:?\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})(?=\s|$|[.,;:!?])"
)
NON_PERSON_TAIL_WORDS = frozenset(
    {"Phone", "Mobile", "Email", "Pan", "Ifsc", "Aadhaar", "Card", "Account", "Branch", "Id", "No", "Number", "Address"}
)

EntitySource = Literal["spacy_ner", "entity_ruler_verified", "deterministic_validator"]


@dataclass(frozen=True)
class DetectedEntity:
    label: str
    start: int
    end: int
    source: EntitySource


@dataclass(frozen=True)
class RedactionOutput:
    redacted_text: str
    entities: list[DetectedEntity]
    model: str
    duration_ms: float


DOCUMENTED_ENTITY_RULER_PATTERNS = [
    {"label": "PAN", "pattern": [{"TEXT": {"REGEX": r"^[A-Za-z]{5}[0-9]{4}[A-Za-z]$"}}]},
    {"label": "IFSC", "pattern": [{"TEXT": {"REGEX": r"^[A-Za-z]{4}0[A-Za-z0-9]{6}$"}}]},
    {
        "label": "EMAIL",
        "pattern": [
            {"LIKE_EMAIL": True},
        ],
    },
    {
        "label": "PHONE",
        "pattern": [
            {"TEXT": {"REGEX": r"^(?:\+?91)?[6-9][0-9]{9}$"}},
        ],
    },
]


def _validate_structured_candidate(label: str, slice_text: str) -> bool:
    if label == "PAN":
        return validate_pan(slice_text)
    if label == "IFSC":
        return validate_ifsc(slice_text)
    if label == "EMAIL":
        return validate_email(slice_text)
    if label == "PHONE":
        return validate_phone_in(slice_text)
    if label == "AADHAAR":
        return validate_aadhaar_verhoeff(slice_text)
    if label == "CARD_NUMBER":
        return validate_card_luhn(slice_text)
    return False


def _resolve_overlaps(candidates: list[DetectedEntity]) -> list[DetectedEntity]:
    """Selects non-overlapping spans, preferring verified deterministic structured PII over statistical NER."""
    priority = {
        "deterministic_validator": 3,
        "entity_ruler_verified": 2,
        "spacy_ner": 1,
    }
    ordered = sorted(
        candidates,
        key=lambda e: (-priority[e.source], -(e.end - e.start), e.start),
    )
    accepted: list[DetectedEntity] = []
    for cand in ordered:
        overlaps = any(not (cand.end <= ex.start or cand.start >= ex.end) for ex in accepted)
        if not overlaps:
            accepted.append(cand)
    return sorted(accepted, key=lambda e: e.start)


class NerRedactionEngine:
    def __init__(self, model_name: str = DEFAULT_SPACY_MODEL, load_immediately: bool = True) -> None:
        self.model_name = model_name
        self._nlp: Language | None = None
        self._load_error: str | None = None
        if load_immediately:
            self.load()

    def load(self) -> bool:
        try:
            nlp = spacy.load(self.model_name)
            if "entity_ruler" not in nlp.pipe_names:
                ruler = nlp.add_pipe("entity_ruler", before="ner")
                ruler.add_patterns(DOCUMENTED_ENTITY_RULER_PATTERNS)  # type: ignore[attr-defined]
            self._nlp = nlp
            self._load_error = None
            return True
        except Exception as exc:  # pragma: no cover - verified explicitly via failure test
            self._nlp = None
            self._load_error = f"Failed to load spaCy model '{self.model_name}': {type(exc).__name__}"
            return False

    @property
    def is_loaded(self) -> bool:
        return self._nlp is not None

    @property
    def load_error(self) -> str | None:
        return self._load_error

    def redact(self, text: str) -> RedactionOutput:
        if self._nlp is None:
            raise RuntimeError(self._load_error or "NER model is unavailable.")

        started = time.perf_counter()
        doc = self._nlp(text)
        candidates: list[DetectedEntity] = []

        # 1. spaCy NER + EntityRuler spans
        for ent in doc.ents:
            if ent.label_ in STRUCTURED_RULER_LABELS:
                if _validate_structured_candidate(ent.label_, ent.text):
                    candidates.append(
                        DetectedEntity(
                            label=ent.label_,
                            start=ent.start_char,
                            end=ent.end_char,
                            source="entity_ruler_verified",
                        )
                    )
            elif ent.label_ in SUPPORTED_SPACY_LABELS:
                cleaned_upper = ent.text.strip().strip(".:,;").upper()
                if ent.label_ == "ORG" and cleaned_upper in NON_ORG_BANKING_ACRONYMS:
                    continue
                candidates.append(
                    DetectedEntity(
                        label=ent.label_,
                        start=ent.start_char,
                        end=ent.end_char,
                        source="spacy_ner",
                    )
                )

        # 1b. Generic contextual PERSON fallback for label-prefixed banking notes
        for match in CONTEXTUAL_PERSON_RE.finditer(text):
            person_span = match.group(1)
            tokens = person_span.split()
            if any(t in NON_PERSON_TAIL_WORDS or t.upper() in NON_ORG_BANKING_ACRONYMS for t in tokens):
                continue
            candidates.append(
                DetectedEntity(
                    label="PERSON",
                    start=match.start(1),
                    end=match.end(1),
                    source="entity_ruler_verified",
                )
            )

        # 2. Checksum-verified Indian & financial structured PII extractors
        for match in AADHAAR_CANDIDATE_RE.finditer(text):
            if validate_aadhaar_verhoeff(match.group(0)):
                candidates.append(
                    DetectedEntity(
                        label="AADHAAR",
                        start=match.start(),
                        end=match.end(),
                        source="deterministic_validator",
                    )
                )

        for match in CARD_CANDIDATE_RE.finditer(text):
            raw_slice = match.group(0).strip(" -")
            trim_start = match.start() + match.group(0).find(raw_slice)
            trim_end = trim_start + len(raw_slice)
            if validate_card_luhn(raw_slice):
                candidates.append(
                    DetectedEntity(
                        label="CARD_NUMBER",
                        start=trim_start,
                        end=trim_end,
                        source="deterministic_validator",
                    )
                )

        for match in EMAIL_CANDIDATE_RE.finditer(text):
            if validate_email(match.group(0)):
                candidates.append(
                    DetectedEntity(
                        label="EMAIL",
                        start=match.start(),
                        end=match.end(),
                        source="deterministic_validator",
                    )
                )

        for match in PHONE_CANDIDATE_RE.finditer(text):
            if validate_phone_in(match.group(0)):
                candidates.append(
                    DetectedEntity(
                        label="PHONE",
                        start=match.start(),
                        end=match.end(),
                        source="deterministic_validator",
                    )
                )

        for match in PAN_CANDIDATE_RE.finditer(text):
            if validate_pan(match.group(0)):
                candidates.append(
                    DetectedEntity(
                        label="PAN",
                        start=match.start(),
                        end=match.end(),
                        source="deterministic_validator",
                    )
                )

        for match in IFSC_CANDIDATE_RE.finditer(text):
            if validate_ifsc(match.group(0)):
                candidates.append(
                    DetectedEntity(
                        label="IFSC",
                        start=match.start(),
                        end=match.end(),
                        source="deterministic_validator",
                    )
                )

        merged = _resolve_overlaps(candidates)

        redacted = text
        for ent in reversed(merged):
            redacted = f"{redacted[:ent.start]}[REDACTED_{ent.label}]{redacted[ent.end:]}"

        duration_ms = round((time.perf_counter() - started) * 1000, 3)
        return RedactionOutput(
            redacted_text=redacted,
            entities=merged,
            model=self.model_name,
            duration_ms=duration_ms,
        )
