# Enterprise RAG Architecture Overview

## Hybrid Retrieval Pipeline
Enterprise RAG Architecture uses a two-stage hybrid retrieval pipeline to combine lexical precision with semantic recall. In full local mode, LangChain EnsembleRetriever fuses sparse BM25 keyword search (weight 0.30) with dense ChromaDB vector similarity using `all-MiniLM-L6-v2` embeddings (weight 0.70). In lightweight cloud mode (designed for 512 MB RAM tiers such as Render Free), retrieval fuses BM25 lexical scoring with TF-IDF cosine similarity (and optional cloud embeddings) via Reciprocal Rank Fusion (RRF), keeping memory usage under 150 MB with zero local PyTorch overhead.

## Cross-Encoder Re-Ranking
In full mode, candidate chunks (top 2× `top_k`) are scored pairwise against the original user query using `cross-encoder/ms-marco-MiniLM-L-6-v2` (`max_length=512`). Cross-attention models joint token interactions between query and passage, normalizing raw logits into bounded 0–1 relevance scores for the Citations Inspector.

## Chunking Strategy
PDF and Markdown documents use `RecursiveCharacterTextSplitter` with `chunk_size=2500` characters and `chunk_overlap=400` characters across paragraph and sentence boundaries. PowerPoint proposals preserve slide boundaries and tag methodology-heavy slides with `is_approach=true` and `priority=high`.

## Citation Governance & Dual-Mode LLM Routing
Prompt rules are centralized in `prompts.yaml`. `AskMyDocsAgent` enforces two strict guardrails:
1. Every factual claim must include an inline bracketed source marker (`[1]`, `[2]`) mapped to a retrieved chunk.
2. When retrieved evidence is insufficient, the model must decline to answer rather than speculate.

LLM provider resolution follows this priority order:
1. **OpenRouter** (`OPENROUTER_API_KEY`, default model `openrouter/free`) via the OpenAI-compatible API endpoint `https://openrouter.ai/api/v1`.
2. **OpenAI** (`OPENAI_API_KEY`, default model `gpt-4o-mini`).
3. **Local Ollama** (`OLLAMA_BASE_URL` / `OLLAMA_MODEL`) for 100% offline execution.
