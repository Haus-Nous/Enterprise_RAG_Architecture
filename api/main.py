import json
import os
import shutil
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

ROOT_DIR = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT_DIR / "src"
DATA_DIR = ROOT_DIR / "data"
SAMPLE_DOCS_DIR = ROOT_DIR / "sample_docs"
TESTS_DIR = ROOT_DIR / "tests"

if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

load_dotenv(ROOT_DIR / ".env")

from rag_engine import RAGEngine  # noqa: E402
from qa_agent import AskMyDocsAgent, get_active_llm_info  # noqa: E402

RATE_LIMIT_MESSAGE = (
    "Free-tier rate limit reached—wait a moment and retry, or switch to Interactive Demo Mode."
)


def _is_rate_limit_error(exc: Exception) -> bool:
    """Detect HTTP 429 / rate-limit errors from OpenRouter or OpenAI clients."""
    status_code = getattr(exc, "status_code", None)
    if status_code == 429:
        return True
    response = getattr(exc, "response", None)
    if response is not None and getattr(response, "status_code", None) == 429:
        return True
    if "ratelimit" in type(exc).__name__.lower():
        return True
    msg = str(exc).lower()
    return (
        "rate limit" in msg
        or "rate_limit" in msg
        or "too many requests" in msg
        or "error code: 429" in msg
        or "status code 429" in msg
        or "http 429" in msg
    )

MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB
ALLOWED_EXTENSIONS = {
    ".pdf": ("rfps", "rfp"),
    ".md": ("markdown", "markdown"),
    ".pptx": ("proposals", "proposal"),
}

app = FastAPI(
    title="Enterprise RAG API",
    description="Production RAG API with Hybrid Retrieval (BM25 + ChromaDB), Cross-Encoder Re-Ranking, and Citations",
    version="2.0.0",
)


def _get_allowed_origins() -> List[str]:
    defaults = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ]
    env_origins = os.getenv("CORS_ORIGINS", "")
    parsed = [origin.strip().rstrip("/") for origin in env_origins.split(",") if origin.strip()]
    # Preserve order while deduplicating
    return list(dict.fromkeys(defaults + parsed))


_origin_regex = os.getenv("CORS_ORIGIN_REGEX", r"^https://.*\.vercel\.app$").strip() or None

app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_allowed_origins(),
    allow_origin_regex=_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Global instances (lazy loaded so health probes stay instant)
rag_engine: Optional[RAGEngine] = None
qa_agent: Optional[AskMyDocsAgent] = None


def _seed_sample_docs_if_empty() -> None:
    """Seed non-confidential sample markdown docs on fresh cloud deployments."""
    if not SAMPLE_DOCS_DIR.exists():
        return
    if _list_disk_documents():
        return
    md_target = DATA_DIR / "markdown"
    md_target.mkdir(parents=True, exist_ok=True)
    for sample in sorted(SAMPLE_DOCS_DIR.glob("*.md")):
        if sample.is_file():
            shutil.copy2(sample, md_target / sample.name)


def get_rag_engine() -> RAGEngine:
    global rag_engine
    if rag_engine is None:
        _seed_sample_docs_if_empty()
        api_key = os.getenv("OPENAI_API_KEY", "")
        chunk_size = int(os.getenv("CHUNK_SIZE", "2500"))
        chunk_overlap = int(os.getenv("CHUNK_OVERLAP", "400"))
        db_path = os.getenv("CHROMA_DB_PATH", str(DATA_DIR / "chroma_db"))
        rag_engine = RAGEngine(
            api_key=api_key,
            db_path=db_path,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
            verbose=True,
        )
        # In lightweight mode on ephemeral cloud disks, auto-index seeded docs once
        if rag_engine.rag_mode == "lightweight" and not rag_engine.all_documents and _list_disk_documents():
            rag_engine.index_documents(
                rfp_dir=str(DATA_DIR / "rfps"),
                proposal_dir=str(DATA_DIR / "proposals"),
                md_dir=str(DATA_DIR / "markdown"),
            )
    return rag_engine


def get_qa_agent() -> AskMyDocsAgent:
    global qa_agent
    if qa_agent is None:
        qa_agent = AskMyDocsAgent(api_key=os.getenv("OPENAI_API_KEY"), verbose=True)
    return qa_agent


def _list_disk_documents() -> List[Dict[str, Any]]:
    docs: List[Dict[str, Any]] = []
    for ext, (folder, doc_type) in ALLOWED_EXTENSIONS.items():
        directory = DATA_DIR / folder
        if not directory.exists():
            continue
        for file_path in sorted(directory.glob(f"*{ext}")):
            if file_path.is_file() and not file_path.name.startswith("."):
                stat = file_path.stat()
                docs.append(
                    {
                        "name": file_path.name,
                        "type": doc_type,
                        "extension": ext,
                        "size_bytes": stat.st_size,
                        "modified_at": datetime.fromtimestamp(stat.st_mtime).isoformat(),
                        "chunks": None,
                        "indexed": False,
                    }
                )
    return docs


class ChatRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=2000)
    top_k: int = Field(default=5, ge=1, le=15)


class EvidenceResponse(BaseModel):
    id: int
    source_file: str
    doc_type: str
    content: str
    similarity_score: float
    raw_score: Optional[float] = None
    page: Optional[int] = None
    chunk_id: str
    metadata: Dict[str, Any] = Field(default_factory=dict)


class ChatResponse(BaseModel):
    answer: str
    evidence: List[EvidenceResponse]
    execution_time_seconds: float
    provider: str
    model: str
    retrieval_mode: str


@app.get("/")
@app.get("/api/health")
def health_check() -> Dict[str, Any]:
    disk_docs = _list_disk_documents()
    stats: Dict[str, Any] = {}
    if rag_engine is not None:
        stats = rag_engine.get_collection_stats()
    llm_info = get_active_llm_info()

    rag_mode = (
        rag_engine.rag_mode
        if rag_engine is not None
        else (os.getenv("RAG_MODE", "").strip().lower() or "auto")
    )
    if rag_engine is not None:
        embed_model = rag_engine.embedding_model_name
        reranker_model = rag_engine.reranker_model_name
    elif rag_mode in ("lightweight", "lite", "light"):
        embed_model = os.getenv("OPENROUTER_EMBED_MODEL", "").strip() or "tfidf-sparse"
        reranker_model = "rrf-lexical-fusion"
    else:
        embed_model = "all-MiniLM-L6-v2"
        reranker_model = "cross-encoder/ms-marco-MiniLM-L-6-v2"

    return {
        "status": "ok",
        "message": "Enterprise RAG API is running",
        "mode": "live",
        "rag_mode": rag_mode,
        "provider": llm_info["provider"],
        "model": llm_info["model"],
        "embedding_model": embed_model,
        "reranker_model": reranker_model,
        "engine_initialized": rag_engine is not None,
        "documents_on_disk": len(disk_docs),
        "total_chunks": stats.get("total_chunks", 0) if stats else None,
        "bm25_ready": stats.get("bm25_ready", False) if stats else False,
        "last_synced_at": stats.get("last_synced_at") if stats else None,
    }


@app.get("/api/documents")
def list_documents() -> Dict[str, Any]:
    disk_docs = _list_disk_documents()
    total_chunks = 0
    last_synced_at = None
    bm25_ready = False
    sync_status = "pending"

    if rag_engine is not None:
        stats = rag_engine.get_collection_stats()
        source_counts = stats.get("sources", {})
        total_chunks = stats.get("total_chunks", 0)
        last_synced_at = stats.get("last_synced_at")
        bm25_ready = bool(stats.get("bm25_ready", False))
        sync_status = "synced" if total_chunks > 0 else "empty"

        for doc in disk_docs:
            count = source_counts.get(doc["name"], 0)
            doc["chunks"] = count
            doc["indexed"] = count > 0
    else:
        sync_status = "ready_to_sync" if disk_docs else "empty"

    return {
        "documents": disk_docs,
        "document_count": len(disk_docs),
        "total_chunks": total_chunks,
        "bm25_ready": bm25_ready,
        "last_synced_at": last_synced_at,
        "sync_status": sync_status,
    }


@app.post("/api/chat", response_model=ChatResponse)
def handle_chat(request: ChatRequest):
    """Handles a user query by retrieving context and generating a cited response."""
    query = request.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Query cannot be empty.")

    try:
        rag = get_rag_engine()
        agent = get_qa_agent()

        answer_text, evidence_list, exec_time = agent.answer_query(
            query=query,
            rag_engine=rag,
            top_k=request.top_k,
        )

        formatted_evidence = [
            EvidenceResponse(
                id=idx,
                source_file=e.source_file,
                doc_type=e.doc_type,
                content=e.content,
                similarity_score=round(float(e.similarity_score), 4),
                raw_score=e.metadata.get("raw_rerank_score"),
                page=e.metadata.get("page"),
                chunk_id=str(e.metadata.get("chunk_id", f"{e.source_file}#c{idx}")),
                metadata=e.metadata,
            )
            for idx, e in enumerate(evidence_list, 1)
        ]

        return ChatResponse(
            answer=answer_text,
            evidence=formatted_evidence,
            execution_time_seconds=round(float(exec_time), 3),
            provider=agent.provider,
            model=agent.model,
            retrieval_mode=rag.retrieval_mode,
        )
    except HTTPException:
        raise
    except Exception as e:
        if _is_rate_limit_error(e):
            raise HTTPException(status_code=429, detail=RATE_LIMIT_MESSAGE)
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/index")
def reindex_database() -> Dict[str, Any]:
    """Forces a complete re-index of the document database."""
    try:
        rag = get_rag_engine()
        rag.clear_collection()
        results = rag.index_documents(
            rfp_dir=str(DATA_DIR / "rfps"),
            proposal_dir=str(DATA_DIR / "proposals"),
            md_dir=str(DATA_DIR / "markdown"),
        )
        return {
            "status": "success",
            "indexed_stats": {
                "documents_processed": results.get("documents_processed", 0),
                "chunks_generated": results.get("chunks_generated", 0),
                "rfp_count": results.get("rfp_count", 0),
                "proposal_count": results.get("proposal_count", 0),
                "markdown_count": results.get("markdown_count", 0),
                "duration_seconds": results.get("duration_seconds", 0.0),
                "errors": results.get("errors", []),
                "file_details": results.get("file_details", []),
                "last_synced_at": results.get("timestamp"),
            },
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/upload")
async def upload_document(file: UploadFile = File(...)) -> Dict[str, Any]:
    """Receives and saves a document to the correct local directory."""
    try:
        if not file.filename:
            raise HTTPException(status_code=400, detail="Missing filename.")

        safe_name = Path(file.filename).name
        ext = Path(safe_name).suffix.lower()

        if ext not in ALLOWED_EXTENSIONS:
            supported = ", ".join(sorted(ALLOWED_EXTENSIONS.keys()))
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file type: {ext}. Supported types: {supported}.",
            )

        folder_name, doc_type = ALLOWED_EXTENSIONS[ext]
        target_dir = DATA_DIR / folder_name
        target_dir.mkdir(parents=True, exist_ok=True)
        file_path = target_dir / safe_name

        # Read with size guard
        total_bytes = 0
        with open(file_path, "wb") as buffer:
            while chunk := await file.read(1024 * 1024):
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_BYTES:
                    buffer.close()
                    file_path.unlink(missing_ok=True)
                    raise HTTPException(
                        status_code=413,
                        detail="File exceeds the 25 MB upload limit.",
                    )
                buffer.write(chunk)

        if total_bytes == 0:
            file_path.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")

        return {
            "status": "success",
            "filename": safe_name,
            "doc_type": doc_type,
            "size_bytes": total_bytes,
            "message": f"{safe_name} uploaded successfully.",
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/evaluation")
def get_evaluation_results() -> Dict[str, Any]:
    """Returns latest Ragas evaluation metrics from tests/eval_summary.json or tests/eval_results.json."""
    summary_path = TESTS_DIR / "eval_summary.json"
    results_path = TESTS_DIR / "eval_results.json"

    if summary_path.exists():
        try:
            with open(summary_path, "r", encoding="utf-8") as f:
                summary = json.load(f)
            details = []
            if results_path.exists():
                with open(results_path, "r", encoding="utf-8") as f:
                    details = json.load(f)
            return {
                "available": True,
                "source": "tests/eval_summary.json",
                "summary": summary,
                "details": details,
            }
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to read evaluation summary: {e}")

    if results_path.exists():
        try:
            with open(results_path, "r", encoding="utf-8") as f:
                rows = json.load(f)
            if isinstance(rows, list) and rows:
                def _avg(key: str) -> Optional[float]:
                    vals = [r[key] for r in rows if isinstance(r.get(key), (int, float))]
                    return round(sum(vals) / len(vals), 4) if vals else None

                summary = {
                    "faithfulness": _avg("faithfulness"),
                    "answer_relevancy": _avg("answer_relevancy"),
                    "context_precision": _avg("context_precision"),
                    "context_recall": _avg("context_recall"),
                    "average_latency_seconds": _avg("latency_seconds"),
                    "dataset_size": len(rows),
                    "evaluated_at": datetime.fromtimestamp(results_path.stat().st_mtime).isoformat(),
                }
                return {
                    "available": True,
                    "source": "tests/eval_results.json",
                    "summary": summary,
                    "details": rows,
                }
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to read evaluation results: {e}")

    return {
        "available": False,
        "source": None,
        "message": "No evaluation run found yet. Run ./tests/run_evaluation.sh to generate live metrics.",
        "summary": None,
        "details": [],
    }
