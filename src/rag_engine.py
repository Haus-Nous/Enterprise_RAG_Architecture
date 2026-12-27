"""
RAG Engine with Evidence Tracking and Logging
Provides transparent visibility into what was retrieved and why
"""

import json
import math
import os
import re
import urllib.error
import urllib.request
import warnings
from collections import Counter
from pathlib import Path
from typing import Any, List, Dict, Optional, Tuple
from datetime import datetime
import ssl

# Fix for macOS SSL certificate verification errors when downloading models
try:
    _create_unverified_https_context = ssl._create_unverified_context
except AttributeError:
    pass
else:
    ssl._create_default_https_context = _create_unverified_https_context

import pdfplumber
from pptx import Presentation
from rank_bm25 import BM25Okapi

from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_core.documents import Document

from data_models import Evidence

_STOPWORDS = {
    "a", "an", "the", "and", "or", "but", "if", "in", "on", "at", "to", "for",
    "of", "with", "by", "from", "as", "is", "was", "are", "were", "be", "been",
    "being", "have", "has", "had", "do", "does", "did", "can", "could", "should",
    "would", "will", "this", "that", "these", "those", "it", "its", "what",
    "which", "who", "how", "when", "where", "why", "your", "our", "their",
}


def _tokenize_text(text: str) -> List[str]:
    """Lightweight tokenizer for BM25 and sparse TF-IDF retrieval."""
    tokens = re.findall(r"[a-z0-9]+", (text or "").lower())
    filtered = [t for t in tokens if t not in _STOPWORDS and len(t) > 1]
    return filtered if filtered else tokens


def _cosine_dense(a: List[float], b: List[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


class RAGEngine:
    """RAG Engine supporting both Full (ChromaDB + CrossEncoder) and Lightweight (BM25 + TF-IDF/RRF) modes."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        db_path: str = "./data/chroma_db",
        embed_model: str = "text-embedding-3-large",
        chunk_size: int = 2500,
        chunk_overlap: int = 400,
        verbose: bool = True
    ):
        self.api_key = api_key or ""
        self.db_path = Path(db_path)
        self.db_path.mkdir(parents=True, exist_ok=True)
        self.collection_name = "ask_my_docs_kb"

        self.chunk_size = chunk_size
        self.chunk_overlap = chunk_overlap
        self.verbose = verbose

        self.indexing_log: List[Dict] = []
        self.retrieval_log: List[Dict] = []
        self.bm25_retriever = None
        self.all_documents: List[Document] = []
        self.last_synced_at: Optional[str] = None

        # Lightweight mode state
        self.light_index_path = self.db_path / "light_index.json"
        self.light_bm25: Optional[BM25Okapi] = None
        self.light_tfidf_vecs: List[Dict[str, float]] = []
        self.light_idf: Dict[str, float] = {}
        self.light_embeddings: List[List[float]] = []
        self.light_embed_model: Optional[str] = None

        # Full mode state
        self.embeddings = None
        self.vectorstore = None
        self.reranker = None

        # Decide mode: explicit RAG_MODE env var or auto-detect installed stack
        requested_mode = os.getenv("RAG_MODE", "").strip().lower()
        if requested_mode in ("lightweight", "lite", "light"):
            self.rag_mode = "lightweight"
        elif requested_mode == "full":
            self.rag_mode = "full"
        else:
            try:
                import sentence_transformers  # noqa: F401
                import langchain_huggingface  # noqa: F401
                self.rag_mode = "full"
            except ImportError:
                self.rag_mode = "lightweight"

        if self.rag_mode == "lightweight":
            self.embedding_model_name = os.getenv("OPENROUTER_EMBED_MODEL", "").strip() or "tfidf-sparse"
            self.reranker_model_name = "rrf-lexical-fusion"
            self._hydrate_light_index()
            if self.verbose:
                print(
                    f"⚡ RAGEngine initialized in LIGHTWEIGHT mode "
                    f"({len(self.all_documents)} chunks loaded, zero PyTorch overhead)"
                )
        else:
            from langchain_huggingface import HuggingFaceEmbeddings
            try:
                from langchain_chroma import Chroma
            except ImportError:
                from langchain_community.vectorstores import Chroma
            from sentence_transformers import CrossEncoder

            self.embedding_model_name = "all-MiniLM-L6-v2"
            self.reranker_model_name = "cross-encoder/ms-marco-MiniLM-L-6-v2"

            # Initialize Free Local Embeddings (Runs on CPU/GPU)
            self.embeddings = HuggingFaceEmbeddings(model_name=self.embedding_model_name)

            # Initialize vector store
            self.vectorstore = Chroma(
                collection_name=self.collection_name,
                embedding_function=self.embeddings,
                persist_directory=str(self.db_path)
            )

            # Initialize CrossEncoder for re-ranking
            self.reranker = CrossEncoder(self.reranker_model_name, max_length=512)
            self._hydrate_bm25_from_store()

    @property
    def retrieval_mode(self) -> str:
        if self.rag_mode == "lightweight":
            if self.light_embeddings:
                return "lightweight_hybrid_bm25_embeddings"
            return "lightweight_hybrid_bm25_tfidf"
        return "hybrid_bm25_chroma_rerank" if self.bm25_retriever else "vector_chroma_rerank"

    def _get_cloud_embed_config(self) -> Optional[Tuple[str, str, str]]:
        """Return (api_key, base_url, model) if cloud embeddings are configured."""
        or_embed_model = os.getenv("OPENROUTER_EMBED_MODEL", "").strip()
        or_key = os.getenv("OPENROUTER_API_KEY", "").strip()
        if or_embed_model and or_key:
            base = os.getenv("OPENROUTER_BASE_URL", "").strip() or "https://openrouter.ai/api/v1"
            return (or_key, base.rstrip("/"), or_embed_model)

        oai_key = os.getenv("OPENAI_API_KEY", "").strip()
        if oai_key and oai_key.lower() not in {"optional_local_key", "your_openai_api_key_here"}:
            embed_model = os.getenv("OPENAI_EMBED_MODEL", "").strip() or "text-embedding-3-small"
            return (oai_key, "https://api.openai.com/v1", embed_model)
        return None

    def _compute_cloud_embeddings(self, texts: List[str]) -> Optional[Tuple[str, List[List[float]]]]:
        """Optionally compute cloud embeddings; return None gracefully on any error."""
        cfg = self._get_cloud_embed_config()
        if not cfg or not texts:
            return None
        api_key, base_url, model = cfg
        try:
            payload = json.dumps({"model": model, "input": texts}).encode("utf-8")
            req = urllib.request.Request(
                f"{base_url}/embeddings",
                data=payload,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "X-Title": "Enterprise RAG Architecture",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                rows = sorted(data.get("data", []), key=lambda item: item.get("index", 0))
                vectors = [row["embedding"] for row in rows if "embedding" in row]
                if len(vectors) == len(texts):
                    return (model, vectors)
        except (urllib.error.HTTPError, urllib.error.URLError, Exception) as e:
            if self.verbose:
                print(f"  ⚠️ Cloud embeddings unavailable ({e}); using BM25 + TF-IDF fallback.")
        return None

    def _build_light_index(self, compute_embeddings: bool = False) -> None:
        """Build BM25Okapi + sparse TF-IDF vectors (and optional cloud embeddings)."""
        if not self.all_documents:
            self.light_bm25 = None
            self.light_tfidf_vecs = []
            self.light_idf = {}
            self.light_embeddings = []
            self.light_embed_model = None
            self.bm25_retriever = None
            return

        tokenized_docs = [_tokenize_text(d.page_content) for d in self.all_documents]
        self.light_bm25 = BM25Okapi(tokenized_docs)
        self.bm25_retriever = self.light_bm25  # Marks BM25 ready for stats checks

        doc_count = len(tokenized_docs)
        df: Counter = Counter()
        for tokens in tokenized_docs:
            for tok in set(tokens):
                df[tok] += 1

        self.light_idf = {
            tok: math.log((doc_count + 1.0) / (freq + 1.0)) + 1.0
            for tok, freq in df.items()
        }

        self.light_tfidf_vecs = []
        for tokens in tokenized_docs:
            counts = Counter(tokens)
            vec = {tok: (cnt / len(tokens)) * self.light_idf[tok] for tok, cnt in counts.items()} if tokens else {}
            norm = math.sqrt(sum(v * v for v in vec.values()))
            if norm > 0:
                vec = {k: v / norm for k, v in vec.items()}
            self.light_tfidf_vecs.append(vec)

        if compute_embeddings:
            emb_res = self._compute_cloud_embeddings([d.page_content for d in self.all_documents])
            if emb_res:
                self.light_embed_model, self.light_embeddings = emb_res
                self.embedding_model_name = self.light_embed_model
            else:
                self.light_embeddings = []
                self.light_embed_model = None
                self.embedding_model_name = "tfidf-sparse"

    def _save_light_index(self) -> None:
        """Persist lightweight index to JSON on disk."""
        payload = {
            "last_synced_at": self.last_synced_at,
            "embed_model": self.light_embed_model,
            "documents": [
                {"page_content": d.page_content, "metadata": d.metadata or {}}
                for d in self.all_documents
            ],
            "embeddings": self.light_embeddings,
        }
        self.light_index_path.parent.mkdir(parents=True, exist_ok=True)
        with open(self.light_index_path, "w", encoding="utf-8") as f:
            json.dump(payload, f)

    def _hydrate_light_index(self) -> None:
        """Load persisted lightweight index from JSON if present."""
        if not self.light_index_path.exists():
            return
        try:
            with open(self.light_index_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            docs = data.get("documents") or []
            self.all_documents = [
                Document(page_content=item["page_content"], metadata=item.get("metadata") or {})
                for item in docs
                if item.get("page_content", "").strip()
            ]
            self.last_synced_at = data.get("last_synced_at")
            saved_embs = data.get("embeddings") or []
            if len(saved_embs) == len(self.all_documents) and saved_embs:
                self.light_embeddings = saved_embs
                self.light_embed_model = data.get("embed_model")
                if self.light_embed_model:
                    self.embedding_model_name = self.light_embed_model
            self._build_light_index(compute_embeddings=False)
        except Exception as e:
            if self.verbose:
                print(f"  ⚠️ Could not hydrate lightweight index: {e}")

    def _hydrate_bm25_from_store(self) -> None:
        """Load existing ChromaDB chunks into BM25 so hybrid search works across restarts."""
        try:
            from langchain_community.retrievers import BM25Retriever

            existing = self.vectorstore.get()
            documents = existing.get("documents") or []
            metadatas = existing.get("metadatas") or []
            if documents:
                self.all_documents = [
                    Document(page_content=text, metadata=meta or {})
                    for text, meta in zip(documents, metadatas)
                    if text and text.strip()
                ]
                if self.all_documents:
                    self.bm25_retriever = BM25Retriever.from_documents(self.all_documents)
                    self.bm25_retriever.k = 10
        except Exception as e:
            if self.verbose:
                print(f"  ⚠️ Could not hydrate BM25 index from ChromaDB: {e}")

    @staticmethod
    def _normalize_rerank_score(raw_score: float) -> float:
        """Convert a CrossEncoder logit score into a bounded 0..1 relevance score."""
        clamped = max(min(float(raw_score), 20.0), -20.0)
        return round(1.0 / (1.0 + math.exp(-clamped)), 4)

    def extract_pdf_text(self, pdf_path: Path) -> str:
        """Extract text from PDF with error handling"""
        if not pdf_path.exists():
            return ""

        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")

                with pdfplumber.open(pdf_path) as pdf:
                    text_parts = []
                    for page_num, page in enumerate(pdf.pages):
                        try:
                            text = page.extract_text()
                            if text and text.strip():
                                text_parts.append(f"[Page {page_num + 1}]\n{text.strip()}")
                        except Exception as e:
                            if self.verbose:
                                print(f"  ⚠️ Skipping page {page_num + 1}: {e}")
                            continue

                    return "\n\n".join(text_parts)
        except Exception as e:
            if self.verbose:
                print(f"  ❌ PDF extraction failed for {pdf_path.name}: {e}")
            return ""

    def extract_markdown_text(self, md_path: Path) -> str:
        """Extract text from Markdown files"""
        if not md_path.exists():
            return ""
        try:
            if self.rag_mode == "lightweight":
                return md_path.read_text(encoding="utf-8", errors="replace").strip()
            from langchain_community.document_loaders import UnstructuredMarkdownLoader

            loader = UnstructuredMarkdownLoader(str(md_path))
            docs = loader.load()
            return "\n\n".join([doc.page_content for doc in docs])
        except Exception:
            try:
                return md_path.read_text(encoding="utf-8", errors="replace").strip()
            except Exception as e:
                if self.verbose:
                    print(f"  ❌ Markdown extraction failed for {md_path.name}: {e}")
                return ""

    def extract_web_text(self, url: str) -> str:
        """Extract text from Web Pages"""
        try:
            from langchain_community.document_loaders import WebBaseLoader

            loader = WebBaseLoader(url)
            docs = loader.load()
            return "\n\n".join([doc.page_content for doc in docs])
        except Exception as e:
            if self.verbose:
                print(f"  ❌ Web extraction failed for {url}: {e}")
            return ""

    def extract_pptx_text(self, pptx_path: Path) -> str:
        """Extract text from PowerPoint with structure preservation"""
        if not pptx_path.exists():
            return ""

        try:
            prs = Presentation(pptx_path)
            slide_texts = []

            for i, slide in enumerate(prs.slides):
                shapes_text = []
                for shape in slide.shapes:
                    try:
                        if hasattr(shape, "text") and shape.text.strip():
                            shapes_text.append(shape.text.strip())
                    except Exception:
                        continue

                if shapes_text:
                    slide_texts.append(f"[Slide {i + 1}]\n" + "\n".join(shapes_text))

            return "\n\n".join(slide_texts)
        except Exception as e:
            if self.verbose:
                print(f"  ❌ PPTX extraction failed for {pptx_path.name}: {e}")
            return ""

    def extract_approach_section(self, pptx_path: Path) -> str:
        """
        Extract ONLY the Approach section slides from a proposal

        This focuses on slides containing:
        - Timeline/schedule information
        - Governance structure (SteerCo, meetings)
        - Modules and activities
        - Workstream breakdowns

        These slides are weighted higher in RAG retrieval for learning patterns.
        """
        if not pptx_path.exists():
            return ""

        try:
            prs = Presentation(pptx_path)
            approach_slides = []

            approach_keywords = [
                'approach', 'methodology', 'timeline', 'workstream', 'work stream',
                'governance', 'steerco', 'steering', 'module', 'activity',
                'deliverable', 'week', 'phase', 'gantt', 'schedule'
            ]

            for i, slide in enumerate(prs.slides):
                shapes_text = []
                all_slide_text = ""

                for shape in slide.shapes:
                    try:
                        if hasattr(shape, "text") and shape.text.strip():
                            text = shape.text.strip()
                            shapes_text.append(text)
                            all_slide_text += text.lower() + " "
                    except Exception:
                        continue

                # Check if this slide is part of approach section
                is_approach_slide = any(keyword in all_slide_text for keyword in approach_keywords)

                if is_approach_slide and shapes_text:
                    slide_content = f"[Approach Slide {i + 1}]\n" + "\n".join(shapes_text)
                    approach_slides.append(slide_content)

            if self.verbose and approach_slides:
                print(f"  🎯 Found {len(approach_slides)} approach slides in {pptx_path.name}")

            return "\n\n".join(approach_slides)

        except Exception as e:
            if self.verbose:
                print(f"  ❌ Approach extraction failed for {pptx_path.name}: {e}")
            return ""

    def chunk_document(
        self,
        text: str,
        doc_type: str,
        source: str,
        preserve_structure: bool = True
    ) -> List[Document]:
        """Create intelligent document chunks"""
        if not text.strip():
            return []

        chunks = []

        if doc_type == "proposal" and preserve_structure:
            # Preserve slide structure for proposals
            slides = text.split("[Slide ")

            for slide in slides:
                if not slide.strip():
                    continue

                # Extract slide number and content
                slide_parts = slide.split("]", 1)
                slide_num = slide_parts[0] if len(slide_parts) > 1 else "0"
                slide_content = slide_parts[1] if len(slide_parts) > 1 else slide

                if len(slide_content) > self.chunk_size:
                    # Split large slides by paragraphs
                    paragraphs = slide_content.split('\n\n')
                    current_chunk = ""

                    for para in paragraphs:
                        if len(current_chunk + para) > self.chunk_size and current_chunk:
                            chunks.append(Document(
                                page_content=current_chunk.strip(),
                                metadata={
                                    "source": source,
                                    "doc_type": doc_type,
                                    "slide": slide_num,
                                    "chunk_type": "slide_section"
                                }
                            ))
                            current_chunk = para
                        else:
                            current_chunk += "\n\n" + para if current_chunk else para

                    if current_chunk:
                        chunks.append(Document(
                            page_content=current_chunk.strip(),
                            metadata={
                                "source": source,
                                "doc_type": doc_type,
                                "slide": slide_num,
                                "chunk_type": "slide_section"
                            }
                        ))
                else:
                    chunks.append(Document(
                        page_content=slide_content.strip(),
                        metadata={
                            "source": source,
                            "doc_type": doc_type,
                            "slide": slide_num,
                            "chunk_type": "full_slide"
                        }
                    ))

        else:
            # Document chunking with semantic awareness
            splitter = RecursiveCharacterTextSplitter(
                chunk_size=self.chunk_size,
                chunk_overlap=self.chunk_overlap,
                separators=["\n\n", "\n", ". ", "! ", "? ", " "],
                length_function=len,
            )

            texts = splitter.split_text(text)
            current_page = None

            for i, chunk in enumerate(texts):
                cleaned = chunk.strip()
                if not cleaned:
                    continue

                page_matches = re.findall(r"\[Page\s+(\d+)\]", cleaned)
                if page_matches:
                    current_page = int(page_matches[0])

                metadata = {
                    "source": source,
                    "doc_type": doc_type,
                    "chunk": i,
                    "chunk_id": f"{source}#c{i + 1}",
                    "chunk_type": "semantic"
                }
                if current_page is not None:
                    metadata["page"] = current_page
                    metadata["chunk_id"] = f"{source}#p{current_page}-c{i + 1}"

                chunks.append(Document(
                    page_content=cleaned,
                    metadata=metadata
                ))

        return chunks

    def index_documents(
        self,
        rfp_dir: str = "./data/rfps",
        proposal_dir: str = "./data/proposals",
        md_dir: str = "./data/markdown"
    ) -> Dict[str, any]:
        """Index all documents with detailed logging"""
        rfp_path = Path(rfp_dir)
        proposal_path = Path(proposal_dir)
        md_path = Path(md_dir)

        indexed_count = 0
        errors = []
        file_details = []
        self.all_documents = []

        start_time = datetime.now()

        # Index RFPs
        if self.verbose:
            print("📄 Indexing RFP documents...")

        rfp_files = sorted(rfp_path.glob("*.pdf")) if rfp_path.exists() else []
        for rfp_file in rfp_files:
            try:
                if self.verbose:
                    print(f"  Processing: {rfp_file.name}")

                text = self.extract_pdf_text(rfp_file)
                if not text:
                    errors.append(f"No text extracted from {rfp_file.name}")
                    continue

                docs = self.chunk_document(text, "rfp", rfp_file.name)
                if docs:
                    if self.vectorstore is not None:
                        self.vectorstore.add_documents(docs)
                    self.all_documents.extend(docs)
                    indexed_count += len(docs)

                    file_details.append({
                        "file": rfp_file.name,
                        "type": "rfp",
                        "chunks": len(docs),
                        "characters": len(text)
                    })

                    if self.verbose:
                        print(f"    ✅ Indexed {len(docs)} chunks ({len(text):,} chars)")
                else:
                    errors.append(f"No chunks created from {rfp_file.name}")

            except Exception as e:
                error_msg = f"Failed to index {rfp_file.name}: {str(e)}"
                errors.append(error_msg)
                if self.verbose:
                    print(f"    ❌ {error_msg}")

        # Index Proposals
        if self.verbose:
            print("\n🎨 Indexing Proposal documents...")

        proposal_files = sorted(proposal_path.glob("*.pptx")) if proposal_path.exists() else []
        for proposal_file in proposal_files:
            try:
                if self.verbose:
                    print(f"  Processing: {proposal_file.name}")

                # Extract ALL slides
                text = self.extract_pptx_text(proposal_file)
                if not text:
                    errors.append(f"No text extracted from {proposal_file.name}")
                    continue

                docs = self.chunk_document(text, "proposal", proposal_file.name)

                # ALSO extract APPROACH section specifically with higher weight
                approach_text = self.extract_approach_section(proposal_file)
                approach_docs = []

                if approach_text:
                    approach_docs = self.chunk_document(approach_text, "proposal_approach", proposal_file.name)

                    # Add metadata flag to approach chunks for prioritized retrieval
                    for doc in approach_docs:
                        doc.metadata['is_approach'] = True
                        doc.metadata['priority'] = 'high'

                # Add all documents to vectorstore
                all_docs = docs + approach_docs

                if all_docs:
                    if self.vectorstore is not None:
                        self.vectorstore.add_documents(all_docs)
                    self.all_documents.extend(all_docs)
                    indexed_count += len(all_docs)

                    file_details.append({
                        "file": proposal_file.name,
                        "type": "proposal",
                        "chunks": len(docs),
                        "approach_chunks": len(approach_docs),
                        "total_chunks": len(all_docs),
                        "characters": len(text),
                        "approach_chars": len(approach_text) if approach_text else 0
                    })

                    if self.verbose:
                        print(f"    ✅ Indexed {len(docs)} general chunks + {len(approach_docs)} approach chunks")
                        print(f"       Total: {len(all_docs)} chunks ({len(text):,} chars)")
                else:
                    errors.append(f"No chunks created from {proposal_file.name}")

            except Exception as e:
                error_msg = f"Failed to index {proposal_file.name}: {str(e)}"
                errors.append(error_msg)
                if self.verbose:
                    print(f"    ❌ {error_msg}")
                    
        # Index Markdown files
        if md_path.exists():
            if self.verbose:
                print("\n📝 Indexing Markdown documents...")
                
            md_files = sorted(md_path.glob("*.md"))
            for md_file in md_files:
                try:
                    if self.verbose:
                        print(f"  Processing: {md_file.name}")

                    text = self.extract_markdown_text(md_file)
                    if not text:
                        errors.append(f"No text extracted from {md_file.name}")
                        continue

                    docs = self.chunk_document(text, "markdown", md_file.name, preserve_structure=False)
                    if docs:
                        if self.vectorstore is not None:
                            self.vectorstore.add_documents(docs)
                        self.all_documents.extend(docs)
                        indexed_count += len(docs)

                        file_details.append({
                            "file": md_file.name,
                            "type": "markdown",
                            "chunks": len(docs),
                            "characters": len(text)
                        })

                        if self.verbose:
                            print(f"    ✅ Indexed {len(docs)} chunks ({len(text):,} chars)")
                    else:
                        errors.append(f"No chunks created from {md_file.name}")

                except Exception as e:
                    error_msg = f"Failed to index {md_file.name}: {str(e)}"
                    errors.append(error_msg)
                    if self.verbose:
                        print(f"    ❌ {error_msg}")
                        
        # Build lexical/hybrid index
        if self.rag_mode == "lightweight":
            self._build_light_index(compute_embeddings=True)
            synced_at = datetime.now().isoformat()
            self.last_synced_at = synced_at
            self._save_light_index()
        else:
            if self.all_documents:
                from langchain_community.retrievers import BM25Retriever

                self.bm25_retriever = BM25Retriever.from_documents(self.all_documents)
                self.bm25_retriever.k = 10
            else:
                self.bm25_retriever = None
            synced_at = datetime.now().isoformat()
            self.last_synced_at = synced_at

        duration = (datetime.now() - start_time).total_seconds()

        # Log indexing results
        log_entry = {
            "timestamp": synced_at,
            "total_chunks": indexed_count,
            "documents_processed": len(file_details),
            "chunks_generated": indexed_count,
            "rfp_count": len([f for f in file_details if f["type"] == "rfp"]),
            "proposal_count": len([f for f in file_details if f["type"] == "proposal"]),
            "markdown_count": len([f for f in file_details if f["type"] == "markdown"]),
            "errors": errors,
            "duration_seconds": round(duration, 3),
            "file_details": file_details
        }

        self.indexing_log.append(log_entry)

        if self.verbose:
            print(f"\n{'='*60}")
            print(f"✅ Indexing Complete!")
            print(f"   Total chunks indexed: {indexed_count}")
            print(f"   RFP files: {len([f for f in file_details if f['type'] == 'rfp'])}")
            print(f"   Proposal files: {len([f for f in file_details if f['type'] == 'proposal'])}")
            print(f"   Duration: {duration:.2f}s")
            if errors:
                print(f"   ⚠️  Errors: {len(errors)}")
            print(f"{'='*60}\n")

        return log_entry

    def retrieve_evidence(
        self,
        query: str,
        doc_types: Optional[List[str]] = None,
        k: int = 15,
        enhance_query: bool = True
    ) -> List[Evidence]:
        """Hybrid Retrieval (BM25 + Vector) and Cross-Encoder Re-ranking"""
        start_time = datetime.now()

        # Enhance query with domain-specific terms (Optional based on domain)
        if enhance_query:
            enhanced_query = f"{query}"
        else:
            enhanced_query = query

        if self.verbose:
            print(f"\n🔍 Hybrid RAG Retrieval & Re-ranking")
            print(f"   Query: {query}")
            print(f"   Doc types: {doc_types or 'all'}")
            print(f"   Top-K final: {k}")

        try:
            if self.rag_mode == "lightweight":
                if not self.all_documents or self.light_bm25 is None:
                    return []

                q_tokens = _tokenize_text(enhanced_query)
                if not q_tokens:
                    return []

                # 1. BM25 lexical scores
                bm25_scores = list(self.light_bm25.get_scores(q_tokens))

                # 2. Sparse TF-IDF cosine similarity scores
                q_counts = Counter(q_tokens)
                q_vec = {
                    tok: (cnt / len(q_tokens)) * self.light_idf.get(tok, 0.0)
                    for tok, cnt in q_counts.items()
                    if tok in self.light_idf
                }
                q_norm = math.sqrt(sum(v * v for v in q_vec.values()))
                tfidf_scores: List[float] = []
                if q_norm > 0:
                    q_vec = {k: v / q_norm for k, v in q_vec.items()}
                    for doc_vec in self.light_tfidf_vecs:
                        tfidf_scores.append(sum(val * doc_vec.get(tok, 0.0) for tok, val in q_vec.items()))
                else:
                    tfidf_scores = [0.0] * len(self.all_documents)

                # 3. Optional cloud embedding similarity
                embed_scores: Optional[List[float]] = None
                if self.light_embeddings and len(self.light_embeddings) == len(self.all_documents):
                    q_emb_res = self._compute_cloud_embeddings([enhanced_query])
                    if q_emb_res and q_emb_res[1]:
                        qv = q_emb_res[1][0]
                        embed_scores = [_cosine_dense(qv, dv) for dv in self.light_embeddings]

                # Filter candidate indices by doc_types
                indices = [
                    i for i, d in enumerate(self.all_documents)
                    if not doc_types or d.metadata.get("doc_type") in doc_types
                ]
                if not indices:
                    return []

                # Reciprocal Rank Fusion (RRF) across available signals
                rrf_k = 60.0
                bm25_rank = {idx: rank for rank, idx in enumerate(sorted(indices, key=lambda i: bm25_scores[i], reverse=True), 1)}
                tfidf_rank = {idx: rank for rank, idx in enumerate(sorted(indices, key=lambda i: tfidf_scores[i], reverse=True), 1)}
                embed_rank = None
                if embed_scores is not None:
                    embed_rank = {idx: rank for rank, idx in enumerate(sorted(indices, key=lambda i: embed_scores[i], reverse=True), 1)}

                scored: List[Tuple[int, float, float]] = []
                max_bm25 = max([bm25_scores[i] for i in indices] + [1e-9])
                for idx in indices:
                    if embed_rank is not None:
                        rrf = 0.35 / (rrf_k + bm25_rank[idx]) + 0.25 / (rrf_k + tfidf_rank[idx]) + 0.40 / (rrf_k + embed_rank[idx])
                        blend = 0.35 * max(bm25_scores[idx] / max_bm25, 0.0) + 0.25 * max(tfidf_scores[idx], 0.0) + 0.40 * max(embed_scores[idx], 0.0)
                    else:
                        rrf = 0.55 / (rrf_k + bm25_rank[idx]) + 0.45 / (rrf_k + tfidf_rank[idx])
                        blend = 0.55 * max(bm25_scores[idx] / max_bm25, 0.0) + 0.45 * max(tfidf_scores[idx], 0.0)
                    scored.append((idx, rrf, min(max(blend, 0.0), 1.0)))

                scored.sort(key=lambda item: (item[2], item[1]), reverse=True)
                top_items = scored[:k]

                evidence_list = []
                for rank_num, (idx, rrf_score, norm_score) in enumerate(top_items, 1):
                    doc = self.all_documents[idx]
                    metadata = dict(doc.metadata or {})
                    metadata["raw_rerank_score"] = round(float(rrf_score), 4)
                    metadata.setdefault("chunk_id", f"{metadata.get('source', 'unknown')}#c{rank_num}")
                    evidence_list.append(
                        Evidence(
                            source_file=metadata.get("source", "unknown"),
                            doc_type=metadata.get("doc_type", "unknown"),
                            content=doc.page_content,
                            similarity_score=round(float(norm_score), 4),
                            metadata=metadata,
                        )
                    )
            else:
                # Full mode: EnsembleRetriever + Cross-Encoder Re-ranking
                if self.bm25_retriever:
                    try:
                        from langchain.retrievers import EnsembleRetriever
                    except ImportError:
                        from langchain_classic.retrievers import EnsembleRetriever

                    vector_retriever = self.vectorstore.as_retriever(search_kwargs={"k": k*2})
                    ensemble_retriever = EnsembleRetriever(
                        retrievers=[self.bm25_retriever, vector_retriever],
                        weights=[0.3, 0.7]
                    )
                    retrieved_docs = ensemble_retriever.invoke(enhanced_query)
                else:
                    retrieved_docs = self.vectorstore.similarity_search(enhanced_query, k=k*2)

                if not retrieved_docs:
                    return []

                # Filter by doc_types if specified
                if doc_types:
                    retrieved_docs = [doc for doc in retrieved_docs if doc.metadata.get("doc_type") in doc_types]

                # Cross-Encoder Re-ranking
                pairs = [[query, doc.page_content] for doc in retrieved_docs]
                scores = self.reranker.predict(pairs)

                # Combine docs and scores, then sort
                doc_score_pairs = list(zip(retrieved_docs, scores))
                doc_score_pairs.sort(key=lambda x: x[1], reverse=True)

                # Take top K
                top_scored_docs = doc_score_pairs[:k]

                # Convert to Evidence objects
                evidence_list = []
                for idx, (doc, score) in enumerate(top_scored_docs, 1):
                    raw_score = float(score)
                    metadata = dict(doc.metadata or {})
                    metadata["raw_rerank_score"] = round(raw_score, 4)
                    metadata.setdefault("chunk_id", f"{metadata.get('source', 'unknown')}#c{idx}")
                    evidence = Evidence(
                        source_file=metadata.get("source", "unknown"),
                        doc_type=metadata.get("doc_type", "unknown"),
                        content=doc.page_content,
                        similarity_score=self._normalize_rerank_score(raw_score),
                        metadata=metadata
                    )
                    evidence_list.append(evidence)

            duration = (datetime.now() - start_time).total_seconds()

            # Log retrieval
            log_entry = {
                "timestamp": datetime.now(),
                "query": query,
                "enhanced_query": enhanced_query if enhance_query else None,
                "doc_types": doc_types,
                "k": k,
                "results_count": len(evidence_list),
                "duration_seconds": duration,
                "top_sources": list(set([e.source_file for e in evidence_list[:5]]))
            }

            self.retrieval_log.append(log_entry)

            if self.verbose:
                print(f"\n   ✅ Retrieved {len(evidence_list)} results in {duration:.2f}s")
                print(f"   Top sources:")
                for source in log_entry["top_sources"]:
                    source_count = len([e for e in evidence_list if e.source_file == source])
                    avg_score = sum([e.similarity_score for e in evidence_list if e.source_file == source]) / source_count
                    print(f"      • {source}: {source_count} chunks (avg similarity: {avg_score:.3f})")

            return evidence_list

        except Exception as e:
            if self.verbose:
                print(f"   ❌ Retrieval failed: {e}")
            return []

    def retrieve_approach_evidence(
        self,
        query: str,
        k: int = 20,
        approach_only: bool = True
    ) -> List[Evidence]:
        """
        Retrieve evidence specifically from APPROACH sections of proposals

        This method prioritizes approach slides over general proposal content,
        ensuring the AI learns from actual approach section patterns.

        Args:
            query: Search query
            k: Number of results to retrieve
            approach_only: If True, only return approach section chunks

        Returns:
            List of Evidence objects from approach sections
        """
        start_time = datetime.now()

        # Enhance query for approach-specific retrieval
        enhanced_query = f"{query} approach methodology timeline workstream module activity governance"

        if self.verbose:
            print(f"\n🎯 APPROACH-FOCUSED RAG Retrieval")
            print(f"   Query: {query}")
            print(f"   Enhanced: {enhanced_query}")
            print(f"   Approach only: {approach_only}")
            print(f"   Top-K: {k}")

        try:
            # Retrieve more results than needed for filtering
            retrieve_k = k * 3 if approach_only else k

            docs_scores = self.vectorstore.similarity_search_with_score(enhanced_query, k=retrieve_k)

            # Filter and prioritize approach sections
            approach_evidence = []
            general_evidence = []

            for doc, score in docs_scores:
                evidence = Evidence(
                    source_file=doc.metadata.get("source", "unknown"),
                    doc_type=doc.metadata.get("doc_type", "unknown"),
                    content=doc.page_content,
                    similarity_score=float(score),
                    metadata=doc.metadata
                )

                # Check if this is an approach section chunk
                if doc.metadata.get('is_approach', False):
                    # Boost approach section results (lower score = better)
                    evidence.similarity_score *= 0.7  # 30% boost
                    approach_evidence.append(evidence)
                else:
                    general_evidence.append(evidence)

            # Combine: prioritize approach sections
            if approach_only:
                evidence_list = approach_evidence[:k]
            else:
                # Mix approach (70%) with general (30%)
                approach_count = int(k * 0.7)
                general_count = k - approach_count
                evidence_list = approach_evidence[:approach_count] + general_evidence[:general_count]

            # Sort by relevance
            evidence_list.sort(key=lambda x: x.similarity_score)

            duration = (datetime.now() - start_time).total_seconds()

            # Log retrieval
            approach_chunk_count = len([e for e in evidence_list if e.metadata.get('is_approach')])

            if self.verbose:
                print(f"\n   ✅ Retrieved {len(evidence_list)} results ({approach_chunk_count} from approach sections)")
                print(f"   Duration: {duration:.2f}s")
                print(f"   Top approach sources:")

                approach_sources = {}
                for e in evidence_list:
                    if e.metadata.get('is_approach'):
                        approach_sources[e.source_file] = approach_sources.get(e.source_file, 0) + 1

                for source, count in sorted(approach_sources.items(), key=lambda x: x[1], reverse=True)[:5]:
                    print(f"      • {source}: {count} approach chunks")

            return evidence_list

        except Exception as e:
            if self.verbose:
                print(f"   ❌ Approach retrieval failed: {e}")
            return []

    def get_collection_stats(self) -> Dict:
        """Get statistics about the vector store collection"""
        try:
            if self.rag_mode == "lightweight":
                sources: Dict[str, int] = {}
                source_types: Dict[str, str] = {}
                doc_types: Dict[str, int] = {"rfp": 0, "proposal": 0, "markdown": 0}
                for doc in self.all_documents:
                    metadata = doc.metadata or {}
                    source = metadata.get("source", "unknown")
                    doc_type = metadata.get("doc_type", "unknown")
                    sources[source] = sources.get(source, 0) + 1
                    source_types[source] = doc_type
                    doc_types[doc_type] = doc_types.get(doc_type, 0) + 1
                return {
                    "total_chunks": len(self.all_documents),
                    "unique_sources": len(sources),
                    "doc_types": doc_types,
                    "sources": sources,
                    "source_types": source_types,
                    "last_synced_at": self.last_synced_at,
                    "bm25_ready": self.light_bm25 is not None,
                    "rag_mode": self.rag_mode,
                }

            collection = self.vectorstore._collection
            count = collection.count()

            # Get all documents to analyze
            all_docs = self.vectorstore.get()

            sources = {}
            source_types = {}
            doc_types = {"rfp": 0, "proposal": 0, "markdown": 0}

            if all_docs and 'metadatas' in all_docs:
                for metadata in all_docs['metadatas']:
                    if not metadata:
                        continue
                    source = metadata.get('source', 'unknown')
                    doc_type = metadata.get('doc_type', 'unknown')

                    sources[source] = sources.get(source, 0) + 1
                    source_types[source] = doc_type
                    doc_types[doc_type] = doc_types.get(doc_type, 0) + 1

            return {
                "total_chunks": count,
                "unique_sources": len(sources),
                "doc_types": doc_types,
                "sources": sources,
                "source_types": source_types,
                "last_synced_at": self.last_synced_at,
                "bm25_ready": self.bm25_retriever is not None,
                "rag_mode": self.rag_mode,
            }
        except Exception as e:
            if self.verbose:
                print(f"⚠️ Could not get collection stats: {e}")
            return {"total_chunks": 0, "unique_sources": 0, "sources": {}, "source_types": {}}

    def clear_collection(self):
        """Clear all documents from the vector store"""
        try:
            if self.rag_mode == "lightweight":
                self.all_documents = []
                self.light_bm25 = None
                self.light_tfidf_vecs = []
                self.light_idf = {}
                self.light_embeddings = []
                self.light_embed_model = None
                self.bm25_retriever = None
                if self.light_index_path.exists():
                    self.light_index_path.unlink(missing_ok=True)
                if self.verbose:
                    print("✅ Lightweight index cleared")
                return

            try:
                from langchain_chroma import Chroma
            except ImportError:
                from langchain_community.vectorstores import Chroma

            # Delete and recreate collection with consistent name
            self.vectorstore._client.delete_collection(self.vectorstore._collection.name)

            self.vectorstore = Chroma(
                collection_name=self.collection_name,
                embedding_function=self.embeddings,
                persist_directory=str(self.db_path)
            )
            self.all_documents = []
            self.bm25_retriever = None

            if self.verbose:
                print("✅ Collection cleared")
        except Exception as e:
            if self.verbose:
                print(f"❌ Failed to clear collection: {e}")
