# Security, Data Governance & SLO Policy

## Encryption & Transport Security
All indexed document artifacts, embeddings, and audit logs stored at rest in production deployments must use AES-256 encryption. External API traffic between the React web client, FastAPI gateway, and LLM inference endpoints enforces TLS 1.3 with HSTS enabled. Uploaded files are strictly allowlisted to `.pdf`, `.md`, and `.pptx` extensions and capped at 25 MB per file.

## API Key & Secret Hygiene
Provider credentials such as `OPENROUTER_API_KEY` and `OPENAI_API_KEY` are loaded exclusively from runtime environment variables or ignored local `.env` files. They are never committed to version control, baked into Docker images, or returned by `/api/health` or `/api/chat`.

## Rate-Limit & Resilience Policy
When OpenRouter free-tier quotas return HTTP 429, the FastAPI backend catches the error gracefully and returns a structured HTTP 429 JSON response guiding users to retry shortly or switch to Interactive Demo Mode, instead of crashing with HTTP 500.

## Latency & Evaluation SLO Targets
Production RAG releases are monitored against Ragas offline evaluation thresholds (`tests/evaluate_rag.py`):
- **Faithfulness target:** >= 0.85
- **Answer Relevancy target:** >= 0.80
- **Context Precision target:** >= 0.78
- **Context Recall target:** >= 0.78
- **P50 query latency (lightweight cloud mode):** < 6s end-to-end including LLM generation.
