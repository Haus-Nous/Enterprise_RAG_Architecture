# Enterprise RAG Architecture

**Live Demo:** https://enterprise-rag-architecture.vercel.app  
**Live API:** https://enterprise-rag-api-dug0.onrender.com/api/health

A deployment-ready, full-stack Retrieval-Augmented Generation (RAG) web application engineered for enterprise document Q&A with **Hybrid Retrieval**, **Cross-Encoder Re-Ranking**, **Strict Inline Citations**, an **Offline Ragas Evaluation Pipeline**, and a **Zero-Key Interactive Demo Mode**.

<p align="center">
  <img src="docs/assets/screenshots/01_landing_page.png" alt="Enterprise RAG Dashboard" width="800">
</p>

---

## Key Features

* **Zero-Key Interactive Demo Mode**
  If the FastAPI backend is unreachable (for example, on a static Vercel deployment) or when you toggle **Try Sample Workspace**, the app lets you explore 3 pre-indexed enterprise documents with inline clickable citations (`[1]`, `[2]`), chunk relevance scores, latency telemetry, and evaluation benchmarks with zero setup.

* **Dual-Mode Retrieval (`RAG_MODE=full` | `lightweight`)**
  * **Full Local Mode:** Fuses sparse **BM25 Keyword Search** (weight `0.30`) with dense **ChromaDB Semantic Vector Search** using `all-MiniLM-L6-v2` (weight `0.70`) and `cross-encoder/ms-marco-MiniLM-L-6-v2` re-ranking.
  * **Lightweight Cloud Mode (`render.yaml` / `Dockerfile`):** Zero PyTorch or ChromaDB overhead (~115 MB peak RSS, comfortably under Render's **512 MB free tier**). Fuses **BM25** lexical scoring with sparse **TF-IDF** cosine similarity (and optional cloud embeddings) via **Reciprocal Rank Fusion (RRF)**, auto-seeding `sample_docs/` on fresh containers.

* **Strict Citation & Hallucination Governance**
  Centralized rules in `prompts.yaml` force inline bracketed source references (`[1]`, `[2]`) and explicit abstention when retrieved context is insufficient.

* **3-Column Workspace & Evaluation Dashboard**
  * **Left Panel:** Drag-and-drop document ingestion (`.pdf`, `.md`, `.pptx`), indexed files list, chunk counts, and live sync status.
  * **Center Panel:** Query console with suggested enterprise prompts, streaming-style answer reveal, and clickable inline citation badges.
  * **Right Panel:** Source Citations Inspector displaying exact retrieved passages, document name, page/chunk ID, and relevance scores.
  * **Evaluation Tab:** Visualizes Faithfulness, Answer Relevance, Context Precision, Context Recall, and Average Latency from `tests/evaluate_rag.py` (or a clearly labeled sample benchmark snapshot when offline).

---

## Run Locally in 3 Commands

```bash
# 1. Install backend dependencies
pip install -r requirements.txt

# 2. Start the FastAPI backend (Terminal 1)
uvicorn api.main:app --reload --port 8000

# 3. Install & start the React frontend (Terminal 2)
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173`. For live cloud LLM responses, set `OPENROUTER_API_KEY` (default model `openrouter/free`) or `OPENAI_API_KEY` in a root `.env` file (copied from `.env.example`). If neither cloud key is set, the backend falls back to local [Ollama](https://ollama.com/) (`ollama run llama3.2`). Even without a running backend, the UI automatically opens in **Interactive Demo Mode**.

---

## System Architecture

```mermaid
graph TD
    subgraph "1. Document Ingestion"
        A["Raw Documents (PDF, PPTX, MD)"] --> B["Chunking & Metadata"]
        B --> C["ChromaDB (all-MiniLM-L6-v2)"]
        B --> D["BM25 Lexical Index"]
    end

    subgraph "2. Hybrid Retrieval & Re-Ranking"
        E["User Query"] --> F["EnsembleRetriever (0.30 BM25 / 0.70 Vector)"]
        C --> F
        D --> F
        F --> G["Candidate Top-2K Chunks"]
        G --> H["Cross-Encoder (ms-marco-MiniLM-L-6-v2)"]
        H --> I["Top-K Ranked Evidence"]
    end

    subgraph "3. Grounded Generation"
        I --> J["AskMyDocsAgent (OpenRouter / OpenAI / Ollama)"]
        K["prompts.yaml Citation Rules"] --> J
        J --> L["Cited Answer + [1], [2] Inspector"]
    end

    subgraph "4. Offline Evaluation"
        M["tests/create_eval_dataset.py"] --> N["Golden QA Dataset"]
        N --> O["tests/evaluate_rag.py (Ragas)"]
        O --> P["tests/eval_summary.json -> Evaluation Tab"]
    end
```

For additional walkthrough screenshots, slides, and demo notes, see [docs/assets/demo/demo_asset_pack.md](docs/assets/demo/demo_asset_pack.md).

---

## Repository Structure

```text
├── api/
│   └── main.py                  # FastAPI server (CORS, upload, index, chat, documents, evaluation)
├── data/                        # Local document storage & ChromaDB persistence (gitignored)
│   ├── chroma_db/               # Vector index persistence
│   ├── markdown/                # Uploaded .md files
│   ├── proposals/               # Uploaded .pptx files
│   └── rfps/                    # Uploaded .pdf files
├── docs/                        # Demo screenshots, slides, and asset pack
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── CitationInspector.jsx
│   │   │   ├── DragDropUpload.jsx
│   │   │   └── EvaluationDashboard.jsx
│   │   ├── data/
│   │   │   └── demoWorkspace.js # Zero-key sample docs, answers, citations, eval snapshot
│   │   ├── lib/
│   │   │   └── api.js           # Typed fetch helpers using VITE_API_BASE_URL
│   │   ├── App.jsx              # 3-column Workspace + Evaluation tab
│   │   └── index.css            # Dark-mode enterprise design system
│   └── vercel.json              # Vercel SPA routing config
├── src/
│   ├── rag_engine.py            # Ingestion, Hybrid Retrieval, BM25 hydration & Re-Ranking
│   ├── qa_agent.py              # LLM orchestration with strict inline citations
│   └── data_models.py           # Pydantic Evidence schema
├── tests/
│   ├── create_eval_dataset.py   # Golden QA dataset generator (Ragas)
│   ├── evaluate_rag.py          # Offline evaluation + latency tracking
│   └── run_evaluation.sh        # Shell runner for evaluation pipeline
├── Dockerfile                   # Python 3.11 FastAPI container image
├── .env.example                 # Complete backend & frontend environment variables
├── prompts.yaml                 # Centralized system prompt & citation guardrails
└── requirements.txt             # Python dependencies
```

---

## Deployment

### Frontend (Vercel)
1. Import [`Haus-Nous/Enterprise_RAG_Architecture`](https://github.com/Haus-Nous/Enterprise_RAG_Architecture) into Vercel.
2. Set **Root Directory** to `frontend`. `frontend/vercel.json` handles build settings and SPA fallback routing automatically.
3. Optional: set `VITE_API_BASE_URL` to your deployed FastAPI origin. If unset or unreachable, visitors seamlessly land in **Interactive Demo Mode**.

### Backend (Render Free Tier / Docker / Hugging Face Spaces)
The backend uses `requirements-lite.txt` and `RAG_MODE=lightweight` by default (~115 MB RAM, no PyTorch), and resolves its LLM provider automatically in this priority order:
1. **`openrouter`** — if `OPENROUTER_API_KEY` is set (uses `https://openrouter.ai/api/v1` with `OPENROUTER_MODEL`, default `openrouter/free`; HTTP `429` rate limits return a user-friendly JSON message instead of a `500`).
2. **`openai`** — else if `OPENAI_API_KEY` is set (`OPENAI_MODEL`, default `gpt-4o-mini`).
3. **`ollama`** — offline local fallback (`OLLAMA_BASE_URL` / `OLLAMA_MODEL`).

`GET /api/health` and `POST /api/chat` expose the active `provider`, `model`, and `rag_mode` (never API keys).

* **Render (Free 512 MB Docker via Blueprint):** [Deploy to Render](https://render.com/deploy?repo=https://github.com/Haus-Nous/Enterprise_RAG_Architecture) reads `render.yaml`, builds `Dockerfile` with `requirements-lite.txt`, and prompts for `OPENROUTER_API_KEY` and `CORS_ORIGINS`.
* **Docker (local or custom host):**
  ```bash
  docker build -t enterprise-rag-api .
  docker run -p 7860:7860 \
    -e OPENROUTER_API_KEY="your_key_here" \
    -e OPENROUTER_MODEL="openrouter/free" \
    -e CORS_ORIGINS="https://your-production-app.vercel.app" \
    -v "$(pwd)/data:/app/data" \
    enterprise-rag-api
  ```
* **Full local ML mode (ChromaDB + Cross-Encoder):** Pass `--build-arg REQUIREMENTS_FILE=requirements.txt` and `-e RAG_MODE=full` (requires ~1–2 GB RAM).
* **Offline fallback:** Omit cloud API keys and pass `-e OLLAMA_BASE_URL="http://host.docker.internal:11434"`.

---

## Offline Evaluation Pipeline

Run Ragas evaluation (requires `OPENAI_API_KEY` for LLM-as-a-judge scoring):

```bash
./tests/run_evaluation.sh
```

This writes per-query results to `tests/eval_results.json` and aggregated KPIs (Faithfulness, Answer Relevancy, Context Precision, Context Recall, and Average Latency) to `tests/eval_summary.json`, which the **Evaluation Tab** loads automatically from `GET /api/evaluation`.
