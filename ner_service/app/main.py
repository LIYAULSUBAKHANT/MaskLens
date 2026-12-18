"""FastAPI HTTP gateway for local MaskLens spaCy NER + deterministic PII redaction."""

from __future__ import annotations

import logging
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.ner_engine import (
    DEFAULT_SPACY_MODEL,
    STRUCTURED_RULER_LABELS,
    SUPPORTED_SPACY_LABELS,
    EntitySource,
    NerRedactionEngine,
)

# Never log raw request bodies or matched PII text
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("masklens.ner_service")

MAX_REDACT_INPUT_CHARS = 10_000


class RedactRequest(BaseModel):
    text: str = Field(
        ...,
        min_length=1,
        max_length=MAX_REDACT_INPUT_CHARS,
        description="Input text to scan and redact locally using spaCy + deterministic validators.",
    )


class EntityAnnotation(BaseModel):
    label: str
    start: int = Field(..., ge=0)
    end: int = Field(..., ge=0)
    source: EntitySource


class RedactResponse(BaseModel):
    success: Literal[True] = True
    redacted_text: str
    entity_count: int = Field(..., ge=0)
    entities: list[EntityAnnotation]
    model: str
    duration_ms: float


class HealthResponse(BaseModel):
    status: Literal["healthy", "degraded"]
    service: str = "masklens-ner-service"
    model: str
    loaded: bool
    entity_ruler_enabled: bool
    supported_labels: list[str]
    error: str | None = None


def create_app(engine: NerRedactionEngine | None = None) -> FastAPI:
    app = FastAPI(
        title="MaskLens NER Redaction Service",
        version="1.0.0",
        docs_url="/docs",
    )
    app.state.engine = engine or NerRedactionEngine(model_name=DEFAULT_SPACY_MODEL)

    @app.get("/health", response_model=HealthResponse)
    def get_health() -> JSONResponse:
        eng: NerRedactionEngine = app.state.engine
        all_labels = sorted(SUPPORTED_SPACY_LABELS | STRUCTURED_RULER_LABELS | {"AADHAAR", "CARD_NUMBER"})
        if not eng.is_loaded:
            payload = HealthResponse(
                status="degraded",
                model=eng.model_name,
                loaded=False,
                entity_ruler_enabled=False,
                supported_labels=all_labels,
                error=eng.load_error or "Model not loaded.",
            )
            return JSONResponse(status_code=503, content=payload.model_dump())

        payload = HealthResponse(
            status="healthy",
            model=eng.model_name,
            loaded=True,
            entity_ruler_enabled=True,
            supported_labels=all_labels,
        )
        return JSONResponse(status_code=200, content=payload.model_dump())

    @app.post("/redact", response_model=RedactResponse)
    def post_redact(request: RedactRequest) -> RedactResponse:
        eng: NerRedactionEngine = app.state.engine
        if not eng.is_loaded:
            raise HTTPException(
                status_code=503,
                detail="NER model is unavailable; failing closed without unredacted fallback.",
            )

        try:
            output = eng.redact(request.text)
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        logger.info(
            "NER redaction completed (input_len=%d, entity_count=%d, duration_ms=%.2f)",
            len(request.text),
            len(output.entities),
            output.duration_ms,
        )

        return RedactResponse(
            redacted_text=output.redacted_text,
            entity_count=len(output.entities),
            entities=[
                EntityAnnotation(
                    label=item.label,
                    start=item.start,
                    end=item.end,
                    source=item.source,
                )
                for item in output.entities
            ],
            model=output.model,
            duration_ms=output.duration_ms,
        )

    return app


app = create_app()
