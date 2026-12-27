export const DEMO_DOCUMENTS = [
  {
    name: 'enterprise_rag_architecture.md',
    type: 'markdown',
    extension: '.md',
    size_bytes: 18420,
    modified_at: '2026-03-11T10:15:00Z',
    chunks: 18,
    indexed: true,
    summary: 'Hybrid BM25 + ChromaDB retrieval, Cross-Encoder re-ranking, chunking parameters, and local Ollama synthesis.',
  },
  {
    name: 'security_data_governance_policy.pdf',
    type: 'rfp',
    extension: '.pdf',
    size_bytes: 412890,
    modified_at: '2026-03-09T14:42:00Z',
    chunks: 24,
    indexed: true,
    pages: 11,
    summary: 'Zero-retention inference rules, AES-256 / TLS 1.3 encryption, RBAC isolation, PII redaction, and audit logging.',
  },
  {
    name: 'enterprise_deployment_runbook.md',
    type: 'markdown',
    extension: '.md',
    size_bytes: 12650,
    modified_at: '2026-03-10T18:05:00Z',
    chunks: 12,
    indexed: true,
    summary: 'Dockerized FastAPI serving, Vercel SPA routing, latency SLO targets, and CI-gated Ragas regression thresholds.',
  },
];

export const DEMO_CHUNKS = {
  arch_hybrid: {
    source_file: 'enterprise_rag_architecture.md',
    doc_type: 'markdown',
    page: 1,
    chunk_id: 'enterprise_rag_architecture.md#c4',
    similarity_score: 0.962,
    raw_score: 3.24,
    content:
      'Hybrid Retrieval combines sparse BM25 lexical matching (weight 0.30) with dense ChromaDB vector similarity using all-MiniLM-L6-v2 embeddings (weight 0.70) inside LangChain EnsembleRetriever. Dense search captures semantic intent while BM25 preserves exact-match recall for SKUs, policy codes, acronyms, and model identifiers. Candidate recall fetches 2× top_k chunks prior to re-ranking.',
  },
  arch_rerank: {
    source_file: 'enterprise_rag_architecture.md',
    doc_type: 'markdown',
    page: 2,
    chunk_id: 'enterprise_rag_architecture.md#c7',
    similarity_score: 0.938,
    raw_score: 2.71,
    content:
      'Retrieved candidate chunks are scored pairwise against the original user query using cross-encoder/ms-marco-MiniLM-L-6-v2 (max_length=512). Unlike bi-encoders that embed query and chunk independently, cross-attention models joint token interactions, cutting false-positive context chunks before prompt assembly and improving Context Precision.',
  },
  arch_chunking: {
    source_file: 'enterprise_rag_architecture.md',
    doc_type: 'markdown',
    page: 2,
    chunk_id: 'enterprise_rag_architecture.md#c9',
    similarity_score: 0.884,
    raw_score: 2.03,
    content:
      'PDF and Markdown documents use RecursiveCharacterTextSplitter with chunk_size=2500 characters and chunk_overlap=400 characters across paragraph and sentence boundaries. PowerPoint proposals preserve slide structure and generate prioritized approach-section metadata tags (is_approach=true, priority=high) for methodology-heavy retrieval.',
  },
  arch_citation: {
    source_file: 'enterprise_rag_architecture.md',
    doc_type: 'markdown',
    page: 3,
    chunk_id: 'enterprise_rag_architecture.md#c14',
    similarity_score: 0.912,
    raw_score: 2.34,
    content:
      'Prompt governance is centralized in prompts.yaml. AskMyDocsAgent enforces two non-negotiable guardrails: (1) every factual claim must include an inline bracketed source marker mapped to a retrieved chunk, and (2) when retrieved evidence is insufficient, the model must decline to speculate rather than extrapolate beyond the context window.',
  },
  sec_encryption: {
    source_file: 'security_data_governance_policy.pdf',
    doc_type: 'rfp',
    page: 4,
    chunk_id: 'security_data_governance_policy.pdf#p4-c8',
    similarity_score: 0.951,
    raw_score: 2.97,
    content:
      '[Page 4] Section 3.2 — Encryption & Transport Security: All indexed embeddings, document artifacts, and audit logs stored at rest must use AES-256 encryption. External API traffic between the web client, FastAPI inference gateway, and model endpoints must enforce TLS 1.3 with HSTS enabled. Uploaded files are restricted to allowlisted MIME types (.pdf, .md, .pptx) and capped at 25 MB.',
  },
  sec_zero_retention: {
    source_file: 'security_data_governance_policy.pdf',
    doc_type: 'rfp',
    page: 6,
    chunk_id: 'security_data_governance_policy.pdf#p6-c13',
    similarity_score: 0.927,
    raw_score: 2.54,
    content:
      '[Page 6] Section 4.1 — Zero-Retention Inference & Air-Gapped Option: Regulated customer documents default to local HuggingFace embeddings (all-MiniLM-L6-v2) and self-hosted Ollama inference (llama3.2) inside the VPC boundary, ensuring zero outbound data egress to third-party LLM providers. Any optional external API integration requires an active zero-data-retention DPA and explicit tenant opt-in.',
  },
  sec_rbac: {
    source_file: 'security_data_governance_policy.pdf',
    doc_type: 'rfp',
    page: 8,
    chunk_id: 'security_data_governance_policy.pdf#p8-c19',
    similarity_score: 0.896,
    raw_score: 2.15,
    content:
      '[Page 8] Section 5.3 — Access Control & Audit Logging: Every query event records tenant ID, document chunk IDs returned, re-ranker scores, latency, and timestamp in immutable append-only audit logs retained for 365 days. Cross-tenant vector isolation is enforced via metadata filters applied prior to similarity ranking.',
  },
  ops_slo: {
    source_file: 'enterprise_deployment_runbook.md',
    doc_type: 'markdown',
    page: 1,
    chunk_id: 'enterprise_deployment_runbook.md#c3',
    similarity_score: 0.944,
    raw_score: 2.83,
    content:
      'Production Latency Budgets: Target end-to-end query latency is p50 <= 1.15s and p95 <= 2.20s for top_k=5 queries over a 10k-chunk collection. Breakdown: BM25 + ChromaDB candidate retrieval ~140ms, Cross-Encoder re-ranking on CPU ~210ms, and local LLM synthesis ~800ms–1.6s depending on output length.',
  },
  ops_ci: {
    source_file: 'enterprise_deployment_runbook.md',
    doc_type: 'markdown',
    page: 2,
    chunk_id: 'enterprise_deployment_runbook.md#c8',
    similarity_score: 0.918,
    raw_score: 2.41,
    content:
      'CI Quality Gates (tests/evaluate_rag.py): Pull requests modifying prompts.yaml, chunking parameters, or retriever weights execute the Ragas evaluation suite against the golden QA dataset. Deployment promotion requires Faithfulness >= 0.85, Answer Relevancy >= 0.82, and Context Precision >= 0.80, with results persisted to tests/eval_summary.json.',
  },
  ops_deploy: {
    source_file: 'enterprise_deployment_runbook.md',
    doc_type: 'markdown',
    page: 3,
    chunk_id: 'enterprise_deployment_runbook.md#c11',
    similarity_score: 0.879,
    raw_score: 1.98,
    content:
      'Deployment Topology: The React/Vite frontend deploys statically on Vercel with SPA fallback routing (frontend/vercel.json) and reads the backend origin from VITE_API_BASE_URL. The FastAPI backend packages inside a multi-layer Python 3.11 Docker image exposing port 8000 with explicit CORS_ORIGINS allowlisting and persistent volume mounting for /app/data.',
  },
};

export const SUGGESTED_QUESTIONS = [
  {
    id: 'hybrid',
    label: 'Hybrid retrieval architecture',
    query: 'How does hybrid retrieval and cross-encoder re-ranking work in this system?',
  },
  {
    id: 'security',
    label: 'Security & zero-retention policy',
    query: 'What encryption, upload limits, and zero-retention controls are enforced?',
  },
  {
    id: 'ci-gates',
    label: 'Latency SLOs & CI gates',
    query: 'What are the production latency budgets and Ragas CI promotion thresholds?',
  },
  {
    id: 'chunking',
    label: 'Chunking & citation rules',
    query: 'How are documents chunked and how does the agent prevent hallucinations?',
  },
  {
    id: 'unanswerable',
    label: 'Test hallucination refusal',
    query: 'What is our Q4 2027 marketing headcount budget in Tokyo?',
  },
];

export const DEMO_QA_SCENARIOS = [
  {
    id: 'hybrid',
    keywords: ['hybrid', 'bm25', 'chroma', 'vector', 'rerank', 're-rank', 'cross-encoder', 'retriever', 'architecture', 'how does'],
    answer: `This system uses a **two-stage retrieval pipeline** designed to balance recall and precision:

- **Stage 1 — Hybrid Candidate Recall:** An \`EnsembleRetriever\` fuses sparse **BM25** lexical search (weight \`0.30\`) for exact acronyms, IDs, and policy terms with dense **ChromaDB** semantic search using \`all-MiniLM-L6-v2\` embeddings (weight \`0.70\`) [1]. It over-fetches \`2× top_k\` candidates before filtering.
- **Stage 2 — Cross-Encoder Re-Ranking:** Every query–chunk pair is jointly scored with \`cross-encoder/ms-marco-MiniLM-L-6-v2\` (\`max_length=512\`) [2]. Because cross-attention inspects query and document tokens together, irrelevant semantic neighbors are demoted before entering the LLM prompt.
- **Grounded Generation:** Only the highest-ranked chunks are passed into \`AskMyDocsAgent\` with strict inline citation rules from \`prompts.yaml\` [3].`,
    evidenceKeys: ['arch_hybrid', 'arch_rerank', 'arch_citation'],
    execution_time_seconds: 1.18,
    retrieval_mode: 'hybrid_bm25_chroma_rerank',
  },
  {
    id: 'security',
    keywords: ['security', 'encrypt', 'aes', 'tls', 'policy', 'retention', 'pii', 'audit', 'rbac', 'upload', 'limit', 'soc', 'privacy', 'zero-retention'],
    answer: `The governance policy enforces **defense-in-depth controls** across ingestion, storage, and inference:

- **Encryption & Upload Guardrails:** Indexed embeddings, uploaded documents, and audit logs use **AES-256** encryption at rest and **TLS 1.3** with HSTS in transit [1]. File ingestion is restricted to \`.pdf\`, \`.md\`, and \`.pptx\` up to **25 MB** [1].
- **Zero-Retention Local Inference:** Regulated corpora default to local HuggingFace embeddings (\`all-MiniLM-L6-v2\`) and VPC-hosted Ollama inference (\`llama3.2\`), preventing outbound data egress to third-party LLM APIs [2]. External providers require a zero-data-retention DPA and explicit tenant opt-in [2].
- **Tenant Isolation & Auditing:** Vector lookups filter by tenant metadata prior to ranking, and every query logs chunk IDs, scores, and latency into immutable **365-day** append-only audit records [3].`,
    evidenceKeys: ['sec_encryption', 'sec_zero_retention', 'sec_rbac'],
    execution_time_seconds: 1.24,
    retrieval_mode: 'hybrid_bm25_chroma_rerank',
  },
  {
    id: 'ci-gates',
    keywords: ['latency', 'slo', 'sla', 'performance', 'budget', 'ci', 'ragas', 'gate', 'threshold', 'deploy', 'vercel', 'docker', 'production', 'runbook'],
    answer: `Production operations are governed by explicit **latency budgets** and **automated CI quality gates**:

- **Latency SLOs (\`top_k=5\`, 10k chunks):** End-to-end targets are **p50 ≤ 1.15s** and **p95 ≤ 2.20s**, split across hybrid retrieval (\`~140ms\`), CPU cross-encoder re-ranking (\`~210ms\`), and local LLM synthesis (\`0.8s–1.6s\`) [1].
- **Ragas CI Regression Gates:** Changes to \`prompts.yaml\`, chunking, or retriever weights trigger \`tests/evaluate_rag.py\`. Promotion requires **Faithfulness ≥ 0.85**, **Answer Relevancy ≥ 0.82**, and **Context Precision ≥ 0.80** [2].
- **Deployment Topology:** The React/Vite UI runs on Vercel with SPA fallback routing (\`frontend/vercel.json\`) pointing to \`VITE_API_BASE_URL\`, while the FastAPI API runs in a Python 3.11 Docker container with strict \`CORS_ORIGINS\` allowlisting [3].`,
    evidenceKeys: ['ops_slo', 'ops_ci', 'ops_deploy'],
    execution_time_seconds: 1.09,
    retrieval_mode: 'hybrid_bm25_chroma_rerank',
  },
  {
    id: 'chunking',
    keywords: ['chunk', 'split', 'overlap', 'hallucinat', 'citation', 'prompt', 'decline', 'pptx', 'slide', 'markdown', 'pdf'],
    answer: `Document ingestion and hallucination prevention work together across both indexing and generation:

- **Structure-Aware Chunking:** PDFs and Markdown use \`RecursiveCharacterTextSplitter\` with \`chunk_size=2500\` and \`chunk_overlap=400\` across paragraph and sentence boundaries [1]. PowerPoint proposals preserve slide structure and tag approach/methodology slides with \`is_approach=true\` and \`priority=high\` [1].
- **Strict Citation Enforcement:** Centralized instructions in \`prompts.yaml\` mandate inline bracketed markers (\`[1]\`, \`[2]\`) mapped to exact retrieved chunks for every factual claim [2].
- **Explicit Abstention:** When retrieved evidence does not answer a query, the agent must decline to answer rather than fabricate missing details [2].`,
    evidenceKeys: ['arch_chunking', 'arch_citation', 'arch_hybrid'],
    execution_time_seconds: 0.96,
    retrieval_mode: 'hybrid_bm25_chroma_rerank',
  },
  {
    id: 'unanswerable',
    keywords: ['tokyo', 'headcount', 'marketing', '2027', 'salary', 'revenue', 'stock', 'weather'],
    answer: `**I cannot answer this question based on the indexed enterprise documents.**

None of the retrieved chunks in the sample workspace contain information about Q4 2027 marketing headcount budgets or Tokyo staffing plans [1]. The closest retrieved passages cover deployment runbooks and governance controls, which do not satisfy the factual threshold required by \`prompts.yaml\` [2].

*This demonstrates strict abstention behavior when retrieval confidence is insufficient.*`,
    evidenceKeys: ['arch_citation', 'ops_deploy'],
    execution_time_seconds: 0.84,
    retrieval_mode: 'hybrid_bm25_chroma_rerank',
  },
];

export const DEMO_EVALUATION = {
  available: true,
  isDemoSnapshot: true,
  source: 'Sample Benchmark Snapshot (tests/evaluate_rag.py schema)',
  summary: {
    faithfulness: 0.914,
    answer_relevancy: 0.886,
    context_precision: 0.862,
    context_recall: 0.848,
    average_latency_seconds: 1.14,
    dataset_size: 10,
    evaluated_at: '2026-03-11T09:30:00Z',
  },
  stage_latencies: [
    { label: 'BM25 + Chroma Retrieval', ms: 142, share: 12 },
    { label: 'Cross-Encoder Re-Rank', ms: 214, share: 19 },
    { label: 'LLM Synthesis (Cited)', ms: 784, share: 69 },
  ],
  details: [
    {
      question: 'How does hybrid retrieval combine BM25 and vector search?',
      faithfulness: 0.96,
      answer_relevancy: 0.93,
      context_precision: 0.92,
      context_recall: 0.90,
      latency_seconds: 1.12,
    },
    {
      question: 'Which encryption standards are mandatory for stored embeddings?',
      faithfulness: 0.94,
      answer_relevancy: 0.91,
      context_precision: 0.89,
      context_recall: 0.88,
      latency_seconds: 1.05,
    },
    {
      question: 'What happens when a query cannot be answered from indexed docs?',
      faithfulness: 0.95,
      answer_relevancy: 0.87,
      context_precision: 0.84,
      context_recall: 0.83,
      latency_seconds: 0.89,
    },
    {
      question: 'What are the CI promotion thresholds in evaluate_rag.py?',
      faithfulness: 0.88,
      answer_relevancy: 0.86,
      context_precision: 0.82,
      context_recall: 0.81,
      latency_seconds: 1.31,
    },
    {
      question: 'How are PowerPoint proposal approach slides prioritized?',
      faithfulness: 0.84,
      answer_relevancy: 0.86,
      context_precision: 0.84,
      context_recall: 0.82,
      latency_seconds: 1.33,
    },
  ],
};

function buildEvidenceList(keys) {
  return keys.map((key, index) => {
    const chunk = DEMO_CHUNKS[key];
    return {
      id: index + 1,
      source_file: chunk.source_file,
      doc_type: chunk.doc_type,
      page: chunk.page,
      chunk_id: chunk.chunk_id,
      content: chunk.content,
      similarity_score: chunk.similarity_score,
      raw_score: chunk.raw_score,
      metadata: {
        source: chunk.source_file,
        doc_type: chunk.doc_type,
        page: chunk.page,
        chunk_id: chunk.chunk_id,
        raw_rerank_score: chunk.raw_score,
      },
    };
  });
}

export function runDemoQuery(query) {
  const normalized = query.trim().toLowerCase();

  // Score each precomputed scenario by keyword overlap
  let bestScenario = null;
  let bestScore = 0;

  for (const scenario of DEMO_QA_SCENARIOS) {
    let score = 0;
    for (const kw of scenario.keywords) {
      if (normalized.includes(kw)) {
        score += kw.length > 5 ? 2 : 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestScenario = scenario;
    }
  }

  if (bestScenario && bestScore > 0) {
    return {
      answer: bestScenario.answer,
      evidence: buildEvidenceList(bestScenario.evidenceKeys),
      execution_time_seconds: bestScenario.execution_time_seconds,
      model: 'demo-mode (pre-indexed)',
      retrieval_mode: bestScenario.retrieval_mode,
      isDemo: true,
    };
  }

  // Generic greeting handling
  if (/^(hi|hello|hey|good morning|good afternoon|what can you do)/i.test(normalized)) {
    return {
      answer:
        'Hello! You are exploring the **Interactive Demo Workspace** with 3 pre-indexed enterprise documents (54 chunks total) [1]. Ask me about **hybrid retrieval**, **security & zero-retention policies**, **chunking & citation rules**, or **latency SLOs and CI gates**—or try an out-of-scope question to see strict abstention in action.',
      evidence: buildEvidenceList(['arch_hybrid', 'sec_zero_retention']),
      execution_time_seconds: 0.42,
      model: 'demo-mode (pre-indexed)',
      retrieval_mode: 'hybrid_bm25_chroma_rerank',
      isDemo: true,
    };
  }

  // Default fallback demonstrating grounded synthesis with retrieved context
  return {
    answer: `Based on the **sample enterprise corpus**, I did not find a direct, high-confidence match for *"${query.trim()}"*—so per the strict citation guardrail in \`prompts.yaml\`, I will not speculate [1].\n\nHere is what the indexed workspace covers if you'd like to narrow your question:\n- **Architecture:** Hybrid BM25 + ChromaDB retrieval and Cross-Encoder re-ranking [2].\n- **Security & Compliance:** AES-256 / TLS 1.3 encryption, zero-retention local inference, and audit logs [3].\n- **Operations:** Production latency SLOs, Docker + Vercel deployment, and Ragas CI gates.`,
    evidence: buildEvidenceList(['arch_citation', 'arch_hybrid', 'sec_encryption']),
    execution_time_seconds: 0.91,
    model: 'demo-mode (pre-indexed)',
    retrieval_mode: 'hybrid_bm25_chroma_rerank',
    isDemo: true,
  };
}
