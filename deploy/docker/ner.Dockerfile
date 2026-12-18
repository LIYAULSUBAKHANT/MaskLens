# MaskLens NER Microservice Dockerfile (Internal-Only, Non-Root)
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MASKLENS_SPACY_MODEL=en_core_web_sm

WORKDIR /app/ner_service

# Install runtime dependencies only
COPY requirements.txt ./
RUN pip install --upgrade pip \
    && pip install -r requirements.txt \
    && python -m spacy download en_core_web_sm \
    && useradd --create-home --shell /usr/sbin/nologin neruser

COPY app ./app
RUN chown -R neruser:neruser /app/ner_service

USER neruser
EXPOSE 8001

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD python -c "import json, urllib.request; r = urllib.request.urlopen('http://127.0.0.1:8001/health', timeout=4); d = json.loads(r.read().decode()); assert r.status == 200 and d.get('loaded') is True"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
