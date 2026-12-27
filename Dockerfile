FROM python:3.11-slim

ARG REQUIREMENTS_FILE=requirements-lite.txt

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=7860 \
    RAG_MODE=lightweight \
    HOME=/home/user \
    HF_HOME=/app/.cache/huggingface \
    SENTENCE_TRANSFORMERS_HOME=/app/.cache/sentence_transformers

# Create non-root user (UID 1000) to match Hugging Face Spaces / hardened cloud runtimes
RUN useradd -m -u 1000 user

WORKDIR /app

# Install minimal system dependencies
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

# Install lightweight dependencies by default (no PyTorch, fits 512 MB Render free tier).
# Override with --build-arg REQUIREMENTS_FILE=requirements.txt for full local ML mode.
COPY requirements-lite.txt requirements.txt ./
RUN pip install --upgrade pip && pip install -r "${REQUIREMENTS_FILE}"

# Copy backend source code, config, and non-confidential sample corpus
COPY api ./api
COPY src ./src
COPY tests ./tests
COPY sample_docs ./sample_docs
COPY prompts.yaml ./prompts.yaml

# Ensure persistent data and model cache directories exist and are writable
RUN mkdir -p /app/data/rfps /app/data/markdown /app/data/proposals /app/data/chroma_db \
             /app/.cache/huggingface /app/.cache/sentence_transformers \
    && chown -R user:user /app \
    && chmod -R 775 /app/data /app/.cache

USER user

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS "http://localhost:${PORT:-7860}/api/health" || exit 1

CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
