"""Tests for MaskLens NER FastAPI microservice and deterministic structured validators."""

from __future__ import annotations

import logging

from fastapi.testclient import TestClient

from app.main import MAX_REDACT_INPUT_CHARS, create_app
from app.ner_engine import NerRedactionEngine
from app.validators import (
    validate_aadhaar_verhoeff,
    validate_card_luhn,
    validate_ifsc,
    validate_pan,
)


def _compute_verhoeff_aadhaar(prefix_11: str) -> str:
    """Computes a synthetic 12-digit Verhoeff-valid Aadhaar string from an 11-digit prefix."""
    from app.validators import VERHOEFF_D, VERHOEFF_P

    inv = (0, 4, 3, 2, 1, 5, 6, 7, 8, 9)
    c = 0
    for i, ch in enumerate(reversed(prefix_11)):
        c = VERHOEFF_D[c][VERHOEFF_P[(i + 1) % 8][int(ch)]]
    return prefix_11 + str(inv[c])


def test_deterministic_validators_verhoeff_luhn_pan_ifsc() -> None:
    valid_aadhaar = _compute_verhoeff_aadhaar("23456789012")
    invalid_aadhaar = _compute_verhoeff_aadhaar("23456789012")[:-1] + str(
        (int(_compute_verhoeff_aadhaar("23456789012")[-1]) + 1) % 10
    )
    assert validate_aadhaar_verhoeff(valid_aadhaar) is True
    assert validate_aadhaar_verhoeff(f"{valid_aadhaar[:4]} {valid_aadhaar[4:8]} {valid_aadhaar[8:]}") is True
    assert validate_aadhaar_verhoeff(invalid_aadhaar) is False
    assert validate_aadhaar_verhoeff("999999999999") is False
    assert validate_aadhaar_verhoeff("123456789012") is False  # Aadhaar cannot start with 1

    assert validate_card_luhn("4111-1111-1111-1111") is True
    assert validate_card_luhn("4111-1111-1111-1112") is False
    assert validate_card_luhn("1111111111111111") is False

    assert validate_pan("ABCDE1234F") is True
    assert validate_pan("AAAAA1234F") is False
    assert validate_ifsc("SBIN0001234") is True
    assert validate_ifsc("SBIN1001234") is False


def test_health_and_redact_spacy_plus_entity_ruler_plus_validators(caplog) -> None:
    app = create_app()
    client = TestClient(app)

    health_res = client.get("/health")
    assert health_res.status_code == 200
    health = health_res.json()
    assert health["status"] == "healthy"
    assert health["model"] == "en_core_web_sm"
    assert health["loaded"] is True
    assert health["entity_ruler_enabled"] is True

    valid_aadhaar = _compute_verhoeff_aadhaar("23412341234")
    spaced_aadhaar = f"{valid_aadhaar[:4]} {valid_aadhaar[4:8]} {valid_aadhaar[8:]}"
    sample_text = (
        f"Customer Rohan Sharma at Infosys called about PAN ABCDE1234F, "
        f"IFSC SBIN0001234, Aadhaar {spaced_aadhaar}, card 4111-1111-1111-1111, "
        f"and email rohan.sharma@example.org."
    )

    with caplog.at_level(logging.INFO, logger="masklens.ner_service"):
        res = client.post("/redact", json={"text": sample_text})

    assert res.status_code == 200
    body = res.json()
    assert body["success"] is True
    assert body["model"] == "en_core_web_sm"
    assert body["entity_count"] == len(body["entities"])

    redacted = body["redacted_text"]
    assert "ABCDE1234F" not in redacted
    assert "SBIN0001234" not in redacted
    assert spaced_aadhaar not in redacted
    assert "4111-1111-1111-1111" not in redacted
    assert "rohan.sharma@example.org" not in redacted
    assert "Rohan Sharma" not in redacted
    assert "[REDACTED_PAN]" in redacted
    assert "[REDACTED_IFSC]" in redacted
    assert "[REDACTED_AADHAAR]" in redacted
    assert "[REDACTED_CARD_NUMBER]" in redacted
    assert "[REDACTED_EMAIL]" in redacted
    assert "[REDACTED_PERSON]" in redacted

    # Offsets must correspond strictly to valid non-overlapping slices of input text
    prev_end = -1
    for ent in body["entities"]:
        assert 0 <= ent["start"] < ent["end"] <= len(sample_text)
        assert ent["start"] >= prev_end
        prev_end = ent["end"]

    # Ensure raw text / PII is never logged
    combined_logs = "\n".join(rec.getMessage() for rec in caplog.records)
    assert "ABCDE1234F" not in combined_logs
    assert spaced_aadhaar not in combined_logs
    assert "rohan.sharma@example.org" not in combined_logs


def test_invalid_checksum_numbers_are_not_false_positive_aadhaar_or_card() -> None:
    app = create_app()
    client = TestClient(app)

    bad_aadhaar = _compute_verhoeff_aadhaar("23412341234")[:-1] + str(
        (int(_compute_verhoeff_aadhaar("23412341234")[-1]) + 1) % 10
    )
    res = client.post(
        "/redact",
        json={"text": f"Reference {bad_aadhaar[:4]} {bad_aadhaar[4:8]} {bad_aadhaar[8:]} and 4111-1111-1111-1112"},
    )
    assert res.status_code == 200
    labels = {e["label"] for e in res.json()["entities"]}
    assert "AADHAAR" not in labels
    assert "CARD_NUMBER" not in labels


def test_input_validation_max_length_and_empty_rejected() -> None:
    app = create_app()
    client = TestClient(app)

    empty_res = client.post("/redact", json={"text": ""})
    assert empty_res.status_code == 422

    too_long_res = client.post("/redact", json={"text": "A" * (MAX_REDACT_INPUT_CHARS + 1)})
    assert too_long_res.status_code == 422


def test_model_load_failure_fails_closed_never_returns_unredacted_text() -> None:
    broken_engine = NerRedactionEngine(model_name="nonexistent_spacy_model_xyz", load_immediately=True)
    assert broken_engine.is_loaded is False
    assert broken_engine.load_error is not None

    app = create_app(engine=broken_engine)
    client = TestClient(app)

    h = client.get("/health")
    assert h.status_code == 503
    assert h.json()["status"] == "degraded"
    assert h.json()["loaded"] is False

    r = client.post("/redact", json={"text": "Customer Rohan PAN ABCDE1234F"})
    assert r.status_code == 503
    assert "ABCDE1234F" not in r.text
    assert "redacted_text" not in r.json()


def test_banking_acronym_suppression_and_labeled_eval_corpus() -> None:
    app = create_app()
    client = TestClient(app)

    valid_aadhaar = _compute_verhoeff_aadhaar("23456789012")
    spaced_aadhaar = f"{valid_aadhaar[:4]} {valid_aadhaar[4:8]} {valid_aadhaar[8:]}"

    # Diverse synthetic labeled evaluation corpus (zero hardcoded demo names in engine)
    eval_cases = [
        (
            "Customer Kavita Menon phone 9876543210 PAN ABCDE1234F email kavita.menon@example.com",
            {("PERSON", "Kavita Menon"), ("PHONE", "9876543210"), ("PAN", "ABCDE1234F"), ("EMAIL", "kavita.menon@example.com")},
        ),
        (
            "Applicant: Arjun Verma submitted IFSC HDFC0001234 and KYC copy for verification.",
            {("PERSON", "Arjun Verma"), ("IFSC", "HDFC0001234")},
        ),
        (
            f"Account Holder Meera Krishnan provided Aadhaar {spaced_aadhaar} and PAN ABCPJ5678K.",
            {("PERSON", "Meera Krishnan"), ("AADHAAR", spaced_aadhaar), ("PAN", "ABCPJ5678K")},
        ),
        (
            "Beneficiary Deepak Joshi requested card 4111-1111-1111-1111 update; DOB and PIN omitted.",
            {("PERSON", "Deepak Joshi"), ("CARD_NUMBER", "4111-1111-1111-1111")},
        ),
        (
            "Verify PAN, IFSC, KYC, CVV, OTP, and UPI flags before closing ticket.",
            set(),
        ),
    ]

    tp = fp = fn = 0
    for text, expected in eval_cases:
        res = client.post("/redact", json={"text": text})
        assert res.status_code == 200
        body = res.json()
        predicted = {(e["label"], text[e["start"]:e["end"]]) for e in body["entities"]}

        # Banking acronyms must never be misclassified as ORG
        for label, span in predicted:
            assert not (label == "ORG" and span.upper() in {"PAN", "IFSC", "KYC", "CVV", "PIN", "DOB", "OTP", "UPI"})

        # Non-overlapping reverse-offset check
        prev_end = -1
        for ent in body["entities"]:
            assert ent["start"] >= prev_end
            prev_end = ent["end"]

        tp += len(predicted & expected)
        fp += len(predicted - expected)
        fn += len(expected - predicted)

    precision = tp / (tp + fp) if (tp + fp) else 1.0
    recall = tp / (tp + fn) if (tp + fn) else 1.0
    assert precision == 1.0, f"Unexpected FP in NER eval corpus: precision={precision:.3f} (tp={tp}, fp={fp}, fn={fn})"
    assert recall == 1.0, f"Unexpected FN in NER eval corpus: recall={recall:.3f} (tp={tp}, fp={fp}, fn={fn})"
