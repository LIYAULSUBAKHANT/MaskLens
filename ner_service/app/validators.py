"""Deterministic structured PII validators mirroring MaskLens backend TypeScript rules."""

import re

VERHOEFF_D = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 2, 3, 4, 0, 6, 7, 8, 9, 5),
    (2, 3, 4, 0, 1, 7, 8, 9, 5, 6),
    (3, 4, 0, 1, 2, 8, 9, 5, 6, 7),
    (4, 0, 1, 2, 3, 9, 5, 6, 7, 8),
    (5, 9, 8, 7, 6, 0, 4, 3, 2, 1),
    (6, 5, 9, 8, 7, 1, 0, 4, 3, 2),
    (7, 6, 5, 9, 8, 2, 1, 0, 4, 3),
    (8, 7, 6, 5, 9, 3, 2, 1, 0, 4),
    (9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
)

VERHOEFF_P = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 5, 7, 6, 2, 8, 3, 0, 9, 4),
    (5, 8, 0, 3, 7, 9, 6, 1, 4, 2),
    (8, 9, 1, 6, 0, 4, 3, 5, 2, 7),
    (9, 4, 5, 3, 1, 2, 6, 8, 7, 0),
    (4, 2, 8, 6, 5, 7, 3, 9, 0, 1),
    (2, 7, 9, 3, 8, 0, 6, 4, 1, 5),
    (7, 0, 4, 6, 9, 1, 3, 2, 5, 8),
)

AADHAAR_DIGITS_RE = re.compile(r"^[2-9][0-9]{11}$")
REPEATED_12_RE = re.compile(r"^(\d)\1{11}$")
CARD_DIGITS_RE = re.compile(r"^[0-9]{13,19}$")
ALL_SAME_DIGIT_RE = re.compile(r"^(\d)\1+$")
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
PAN_REPEATED_PREFIX_RE = re.compile(r"^([A-Z])\1{4}")
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
PHONE_IN_RE = re.compile(r"^(?:\+?91[\s-]?)?[6-9][0-9]{9}$")


def validate_aadhaar_verhoeff(raw_input: str) -> bool:
    trimmed = raw_input.strip()
    if not trimmed or len(trimmed) > 24:
        return False
    if not re.match(r"^[\d\s-]+$", trimmed):
        return False
    digits = re.sub(r"[\s-]", "", trimmed)
    if not AADHAAR_DIGITS_RE.match(digits) or REPEATED_12_RE.match(digits):
        return False

    checksum = 0
    for i, ch in enumerate(reversed(digits)):
        checksum = VERHOEFF_D[checksum][VERHOEFF_P[i % 8][int(ch)]]
    return checksum == 0


def validate_card_luhn(raw_input: str) -> bool:
    trimmed = raw_input.strip()
    if not trimmed or len(trimmed) > 32:
        return False
    if not re.match(r"^[\d\s-]+$", trimmed):
        return False
    digits = re.sub(r"[\s-]", "", trimmed)
    if not CARD_DIGITS_RE.match(digits) or ALL_SAME_DIGIT_RE.match(digits):
        return False

    total = 0
    should_double = False
    for ch in reversed(digits):
        digit = int(ch)
        if should_double:
            digit *= 2
            if digit > 9:
                digit -= 9
        total += digit
        should_double = not should_double
    return total % 10 == 0


def validate_pan(raw_input: str) -> bool:
    normalized = raw_input.strip().upper()
    return (
        len(normalized) == 10
        and bool(PAN_RE.match(normalized))
        and not bool(PAN_REPEATED_PREFIX_RE.match(normalized))
    )


def validate_ifsc(raw_input: str) -> bool:
    normalized = raw_input.strip().upper()
    return len(normalized) == 11 and bool(IFSC_RE.match(normalized))


def validate_email(raw_input: str) -> bool:
    trimmed = raw_input.strip()
    return 5 <= len(trimmed) <= 254 and bool(EMAIL_RE.match(trimmed))


def validate_phone_in(raw_input: str) -> bool:
    trimmed = raw_input.strip()
    compact = re.sub(r"[\s()-]", "", trimmed)
    return bool(PHONE_IN_RE.match(compact))
