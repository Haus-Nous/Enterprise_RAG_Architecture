FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=7860 \
    HOME=/home/user \
    HF_HOME=/app/.cache/huggingface \
    SENTENCE_TRANSFORMERS_HOME=/app/.cache/sentence_transformers

# Create non-root user (UID 1000) to match Hugging Face Spaces runtime
RUN useradd -m -u 1000 user

WORKDIR /app

# Install minimal system dependencies for PDF extraction and scientific wheels
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential curl \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies first for better layer caching
COPY requirements.txt .
RUN pip install --upgrade pip && pip install -r requirements.txt

# Copy backend source code and config
COPY api ./api
COPY src ./src
COPY tests ./tests
COPY prompts.yaml ./prompts.yaml

# Ensure persistent data and model cache directories exist and are writable
RUN mkdir -p /app/data/rfps /app/data/markdown /app/data/proposals /app/data/chroma_db \
             /app/.cache/huggingface /app/.cache/sentence_transformers \
    && chown -R user:user /app \
    && chmod -R 775 /app/data /app/.cache

USER user

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD curl -fsS "http://localhost:${PORT:-7860}/api/health" || exit 1

CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
