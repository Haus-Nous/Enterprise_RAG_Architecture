# Enterprise Deployment Runbook

## Frontend Deployment (Vercel)
The React + Vite frontend resides in `frontend/` and is deployed on Vercel using `frontend/vercel.json` for SPA fallback routing. Set `VITE_API_BASE_URL` to the deployed FastAPI origin without a trailing slash. If the backend is unreachable or cold-starting, the frontend automatically falls back to **Zero-Key Interactive Demo Mode**.

## Backend Deployment (Render Free Tier / Docker)
The backend container uses `Dockerfile` with `requirements-lite.txt` and `RAG_MODE=lightweight` by default to boot quickly within 512 MB RAM:
- **Build time:** Under 1 minute (no PyTorch or CUDA wheels).
- **Port:** Respects `$PORT` (defaults to `7860`, compatible with both Hugging Face Spaces and Render).
- **Non-root runtime:** Executes as UID `1000` (`user`) with writable `/app/data` and `/app/.cache` directories.
- **CORS:** Explicitly allows localhost dev servers, configured `CORS_ORIGINS`, and Vercel preview/production origins matching `^https://.*\.vercel\.app$`.

## Health & Observability Endpoints
- `GET /api/health` returns active `provider`, `model`, `rag_mode`, `embedding_model`, `reranker_model`, chunk count, and BM25 readiness.
- `GET /api/documents` lists documents on disk, chunk counts, and sync status.
- `POST /api/upload` and `POST /api/index` ingest and re-index `.pdf`, `.md`, and `.pptx` files live.
- `POST /api/chat` runs hybrid retrieval and cited answer generation.
- `GET /api/evaluation` serves Ragas benchmark results from `tests/eval_summary.json`.
