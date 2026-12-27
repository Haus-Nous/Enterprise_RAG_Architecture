import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Send,
  Database,
  RefreshCcw,
  FileText,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  FlaskConical,
  MessageSquareText,
  Clock,
  Layers,
  Radio,
  WifiOff,
  RotateCcw,
  ChevronRight,
  Cpu,
} from 'lucide-react';
import DragDropUpload from './components/DragDropUpload';
import CitationInspector from './components/CitationInspector';
import EvaluationDashboard from './components/EvaluationDashboard';
import {
  API_BASE_URL,
  checkBackendHealth,
  fetchDocuments,
  fetchEvaluationMetrics,
  reindexDatabase,
  sendChatQuery,
} from './lib/api';
import {
  DEMO_DOCUMENTS,
  DEMO_EVALUATION,
  SUGGESTED_QUESTIONS,
  runDemoQuery,
} from './data/demoWorkspace';

const formatFileSize = (bytes) => {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatSyncTime = (iso) => {
  if (!iso) return 'Not synced yet';
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Synced';
  }
};

/**
 * Converts standalone [1], [2] citation markers into internal #cite-n links
 * outside inline/fenced code so ReactMarkdown renders clickable citation badges.
 */
function injectCitationLinks(markdown, validIds) {
  if (!markdown || !validIds || validIds.size === 0) return markdown;
  const parts = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // Skip code blocks and inline code
      return part.replace(/\[(\d{1,2})\](?!\()/g, (match, numStr) => {
        const num = Number(numStr);
        return validIds.has(num) ? `[${num}](#cite-${num})` : match;
      });
    })
    .join('');
}

function AnswerMarkdown({ content, evidence, activeCitationId, onCitationClick }) {
  const validIds = useMemo(
    () => new Set((evidence || []).map((e) => Number(e.id))),
    [evidence]
  );

  const processed = useMemo(
    () => injectCitationLinks(content, validIds),
    [content, validIds]
  );

  const components = useMemo(
    () => ({
      a({ href, children, ...props }) {
        if (href && href.startsWith('#cite-')) {
          const id = Number(href.replace('#cite-', ''));
          const isSelected = id === activeCitationId;
          return (
            <button
              type="button"
              className={`inline-citation-badge ${isSelected ? 'active' : ''}`}
              onClick={() => onCitationClick(id, evidence)}
              title={`Inspect source chunk [${id}]`}
            >
              [{id}]
            </button>
          );
        }
        return (
          <a href={href} target="_blank" rel="noreferrer" {...props}>
            {children}
          </a>
        );
      },
    }),
    [activeCitationId, evidence, onCitationClick]
  );

  return (
    <div className="markdown-body">
      <ReactMarkdown components={components}>{processed}</ReactMarkdown>
    </div>
  );
}

const DEMO_TOTAL_CHUNKS = DEMO_DOCUMENTS.reduce((acc, doc) => acc + (doc.chunks || 0), 0);

function App() {
  const [activeTab, setActiveTab] = useState('workspace'); // 'workspace' | 'evaluation'
  const [mode, setMode] = useState('checking'); // 'checking' | 'live' | 'demo'
  const [backendReason, setBackendReason] = useState('');
  const [backendHealth, setBackendHealth] = useState(null);

  const [documents, setDocuments] = useState(DEMO_DOCUMENTS);
  const [totalChunks, setTotalChunks] = useState(DEMO_TOTAL_CHUNKS);
  const [syncStatus, setSyncStatus] = useState('synced'); // 'synced' | 'syncing' | 'ready_to_sync' | 'error' | 'empty'
  const [lastSyncedAt, setLastSyncedAt] = useState('2026-03-11T10:15:00Z');
  const [isIndexing, setIsIndexing] = useState(false);
  const [syncBanner, setSyncBanner] = useState(null);

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const [inspectorEvidence, setInspectorEvidence] = useState([]);
  const [selectedCitationId, setSelectedCitationId] = useState(null);

  const [evaluation, setEvaluation] = useState(DEMO_EVALUATION);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const streamTimerRef = useRef(null);

  const clearStreamTimer = () => {
    if (streamTimerRef.current) {
      clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearStreamTimer();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const loadLiveDocuments = useCallback(async () => {
    const docData = await fetchDocuments();
    setDocuments(docData.documents || []);
    setTotalChunks(docData.total_chunks || 0);
    setSyncStatus(docData.sync_status || 'ready_to_sync');
    if (docData.last_synced_at) {
      setLastSyncedAt(docData.last_synced_at);
    }
  }, []);

  const loadLiveEvaluation = useCallback(async () => {
    try {
      const evalData = await fetchEvaluationMetrics();
      if (evalData?.available && evalData.summary) {
        setEvaluation({
          ...evalData,
          isDemoSnapshot: false,
        });
      } else {
        setEvaluation(DEMO_EVALUATION);
      }
    } catch {
      setEvaluation(DEMO_EVALUATION);
    }
  }, []);

  const activateDemoMode = useCallback((reason = '') => {
    setMode('demo');
    setBackendReason(reason);
    setDocuments(DEMO_DOCUMENTS);
    setTotalChunks(DEMO_TOTAL_CHUNKS);
    setSyncStatus('synced');
    setLastSyncedAt('2026-03-11T10:15:00Z');
    setEvaluation(DEMO_EVALUATION);
  }, []);

  const connectToBackend = useCallback(
    async (showFeedback = false) => {
      setMode('checking');
      setBackendReason('');
      try {
        const health = await checkBackendHealth();
        setBackendHealth(health);
        setMode('live');
        await Promise.all([loadLiveDocuments(), loadLiveEvaluation()]);
        if (showFeedback) {
          setSyncBanner({ type: 'success', message: `Connected to live API at ${API_BASE_URL}` });
          setTimeout(() => setSyncBanner(null), 3500);
        }
      } catch (err) {
        activateDemoMode(err?.message || 'Backend unreachable');
        if (showFeedback) {
          setSyncBanner({
            type: 'info',
            message: `API unreachable (${API_BASE_URL}). Running interactive Sample Workspace.`,
          });
          setTimeout(() => setSyncBanner(null), 4000);
        }
      }
    },
    [activateDemoMode, loadLiveDocuments, loadLiveEvaluation]
  );

  useEffect(() => {
    connectToBackend(false);
  }, [connectToBackend]);

  const handleCitationSelect = useCallback((citationId, evidenceList) => {
    if (evidenceList && evidenceList.length > 0) {
      setInspectorEvidence(evidenceList);
    }
    setSelectedCitationId(citationId);
  }, []);

  const handleReindex = useCallback(async () => {
    if (mode === 'demo') {
      setIsIndexing(true);
      setSyncStatus('syncing');
      setTimeout(() => {
        setIsIndexing(false);
        setSyncStatus('synced');
        setLastSyncedAt(new Date().toISOString());
        setSyncBanner({
          type: 'info',
          message: 'Sample Workspace refreshed (54 pre-indexed chunks).',
        });
        setTimeout(() => setSyncBanner(null), 3500);
      }, 650);
      return;
    }

    setIsIndexing(true);
    setSyncStatus('syncing');
    setSyncBanner(null);

    try {
      const data = await reindexDatabase();
      const stats = data.indexed_stats || {};
      setTotalChunks(stats.chunks_generated || 0);
      setLastSyncedAt(stats.last_synced_at || new Date().toISOString());
      setSyncStatus((stats.chunks_generated || 0) > 0 ? 'synced' : 'empty');
      await loadLiveDocuments();
      setSyncBanner({
        type: 'success',
        message: `Indexed ${stats.documents_processed || 0} files (${stats.chunks_generated || 0} chunks) in ${stats.duration_seconds ?? 0}s.`,
      });
      setTimeout(() => setSyncBanner(null), 4500);
    } catch (err) {
      setSyncStatus('error');
      setSyncBanner({
        type: 'error',
        message: err.message || 'Failed to re-index database.',
      });
    } finally {
      setIsIndexing(false);
    }
  }, [loadLiveDocuments, mode]);

  const streamBotMessage = useCallback((msgMeta) => {
    clearStreamTimer();
    const fullText = msgMeta.content;
    const tokens = fullText.split(/(\s+)/);
    let cursor = 0;
    const step = Math.max(2, Math.ceil(tokens.length / 42));

    setMessages((prev) => [...prev, { ...msgMeta, content: '', isStreaming: true }]);

    if (msgMeta.evidence?.length > 0) {
      setInspectorEvidence(msgMeta.evidence);
      setSelectedCitationId(msgMeta.evidence[0].id);
    }

    streamTimerRef.current = setInterval(() => {
      cursor += step;
      if (cursor >= tokens.length) {
        clearStreamTimer();
        setMessages((prev) =>
          prev.map((m) => (m.id === msgMeta.id ? { ...m, content: fullText, isStreaming: false } : m))
        );
      } else {
        const partial = tokens.slice(0, cursor).join('');
        setMessages((prev) =>
          prev.map((m) => (m.id === msgMeta.id ? { ...m, content: partial } : m))
        );
      }
    }, 22);
  }, []);

  const submitQuery = useCallback(
    async (rawQuery) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || isLoading) return;

      const userMsg = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: trimmed,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setIsLoading(true);

      if (mode === 'demo') {
        await new Promise((resolve) => setTimeout(resolve, 420));
        const demoResult = runDemoQuery(trimmed);
        setIsLoading(false);
        streamBotMessage({
          id: `b-${Date.now() + 1}`,
          role: 'bot',
          content: demoResult.answer,
          evidence: demoResult.evidence,
          execTime: demoResult.execution_time_seconds,
          retrievalMode: demoResult.retrieval_mode,
          model: demoResult.model,
          isDemo: true,
        });
        return;
      }

      try {
        const data = await sendChatQuery(trimmed, 5);
        const normalizedEvidence = (data.evidence || []).map((item, idx) => ({
          ...item,
          id: item.id ?? idx + 1,
          chunk_id: item.chunk_id || item.metadata?.chunk_id || `c${idx + 1}`,
          page: item.page ?? item.metadata?.page ?? null,
          raw_score: item.raw_score ?? item.metadata?.raw_rerank_score ?? null,
        }));

        setIsLoading(false);
        streamBotMessage({
          id: `b-${Date.now() + 1}`,
          role: 'bot',
          content: data.answer || 'No answer returned by backend.',
          evidence: normalizedEvidence,
          execTime: data.execution_time_seconds,
          retrievalMode: data.retrieval_mode || 'hybrid_bm25_chroma_rerank',
          model: data.model || backendHealth?.model || 'ollama',
          isDemo: false,
        });
      } catch (err) {
        setIsLoading(false);
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now() + 1}`,
            role: 'bot',
            content:
              err.message ||
              `Unable to reach ${API_BASE_URL}. Confirm the FastAPI server and Ollama are running, or switch to the Sample Workspace.`,
            isError: true,
            evidence: [],
          },
        ]);
      } finally {
        setTimeout(() => inputRef.current?.focus(), 20);
      }
    },
    [backendHealth?.model, isLoading, mode, streamBotMessage]
  );

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitQuery(input);
    }
  };

  const handleClearChat = () => {
    clearStreamTimer();
    setMessages([]);
    setInspectorEvidence([]);
    setSelectedCitationId(null);
  };

  const handleDemoUpload = useCallback((file) => {
    setDocuments((prev) => {
      if (prev.some((d) => d.name === file.name)) return prev;
      return [
        {
          name: file.name,
          type: file.name.toLowerCase().endsWith('.pdf')
            ? 'rfp'
            : file.name.toLowerCase().endsWith('.pptx')
              ? 'proposal'
              : 'markdown',
          extension: file.name.slice(file.name.lastIndexOf('.')).toLowerCase(),
          size_bytes: file.size,
          modified_at: new Date().toISOString(),
          chunks: null,
          indexed: false,
          stagedInDemo: true,
        },
        ...prev,
      ];
    });
  }, []);

  const syncLabel =
    syncStatus === 'syncing'
      ? 'Syncing…'
      : syncStatus === 'synced'
        ? 'Synced'
        : syncStatus === 'ready_to_sync'
          ? 'Ready to sync'
          : syncStatus === 'error'
            ? 'Sync error'
            : 'Empty';

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-mark" aria-hidden="true">
            <Database size={16} />
          </div>
          <div className="brand-text">
            <h1>Enterprise RAG</h1>
            <span className="brand-sub">Hybrid Retrieval · Cross-Encoder · Cited Q&amp;A</span>
          </div>
        </div>

        <nav className="topbar-nav" role="tablist" aria-label="Primary workspace views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'workspace'}
            className={`nav-tab ${activeTab === 'workspace' ? 'active' : ''}`}
            onClick={() => setActiveTab('workspace')}
          >
            <MessageSquareText size={14} />
            Workspace
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'evaluation'}
            className={`nav-tab ${activeTab === 'evaluation' ? 'active' : ''}`}
            onClick={() => setActiveTab('evaluation')}
          >
            <FlaskConical size={14} />
            Evaluation
          </button>
        </nav>

        <div className="topbar-right">
          {mode === 'checking' ? (
            <span className="mode-pill checking">
              <Loader2 size={12} className="spin-icon" /> Connecting…
            </span>
          ) : mode === 'live' ? (
            <div className="mode-controls">
              <span className="mode-pill live" title={`Connected to ${API_BASE_URL}`}>
                <Radio size={12} /> Live API
              </span>
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => activateDemoMode('Manually switched to sample workspace')}
              >
                Try Sample Workspace
              </button>
            </div>
          ) : (
            <div className="mode-controls">
              <span
                className="mode-pill demo"
                title={backendReason || 'Zero-key interactive demo mode'}
              >
                <Sparkles size={12} /> Sample Workspace
              </span>
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => connectToBackend(true)}
                title={`Attempt connection to ${API_BASE_URL}`}
              >
                <RotateCcw size={12} /> Connect API
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Mode Banner */}
      {mode === 'demo' && (
        <div className="demo-banner">
          <div className="demo-banner-left">
            <WifiOff size={13} />
            <span>
              <strong>Zero-Key Demo Mode:</strong> Exploring 3 pre-indexed enterprise documents
              with real inline citations, chunk scores, and latency telemetry.
            </span>
          </div>
          <span className="demo-banner-endpoint mono">API target: {API_BASE_URL}</span>
        </div>
      )}

      {/* Main Content */}
      {activeTab === 'evaluation' ? (
        <main className="eval-main">
          <EvaluationDashboard evaluation={evaluation} mode={mode} />
        </main>
      ) : (
        <main className="workspace-grid">
          {/* LEFT PANEL: Knowledge Base & Upload */}
          <aside className="panel panel-left" aria-label="Knowledge Base Panel">
            <div className="panel-header">
              <div className="panel-header-title">
                <Layers size={14} className="panel-icon" />
                <span>Knowledge Base</span>
              </div>
              <span className={`sync-badge ${syncStatus}`}>
                <span className="sync-dot" />
                {syncLabel}
              </span>
            </div>

            <div className="panel-scroll">
              {/* Index Metrics */}
              <div className="stats-strip">
                <div className="stat-box">
                  <span className="stat-label">Documents</span>
                  <span className="stat-val">{documents.length}</span>
                </div>
                <div className="stat-box">
                  <span className="stat-label">Chunks</span>
                  <span className="stat-val">{totalChunks}</span>
                </div>
              </div>

              <div className="pipeline-meta">
                <div className="pipeline-row">
                  <span>Vector Search</span>
                  <span className="mono tiny-ok">
                    <CheckCircle2 size={11} /> MiniLM-L6
                  </span>
                </div>
                <div className="pipeline-row">
                  <span>Lexical Index</span>
                  <span className="mono tiny-ok">
                    <CheckCircle2 size={11} /> BM25
                  </span>
                </div>
                <div className="pipeline-row">
                  <span>Re-Ranker</span>
                  <span className="mono tiny-ok">
                    <Cpu size={11} /> MS-MARCO
                  </span>
                </div>
                <div className="pipeline-row">
                  <span>Last Sync</span>
                  <span className="mono muted">{formatSyncTime(lastSyncedAt)}</span>
                </div>
              </div>

              {/* Upload */}
              <div className="sidebar-block">
                <div className="section-label">Ingest Document</div>
                <DragDropUpload
                  mode={mode}
                  onUploadSuccess={handleReindex}
                  onDemoUpload={handleDemoUpload}
                />
              </div>

              {/* Sync Action */}
              <button
                type="button"
                className="btn-primary-full"
                onClick={handleReindex}
                disabled={isIndexing}
              >
                <RefreshCcw size={14} className={isIndexing ? 'spin-icon' : ''} />
                {isIndexing ? 'Re-Indexing Corpus…' : 'Re-Index Database'}
              </button>

              {syncBanner && (
                <div className={`sync-toast ${syncBanner.type}`}>
                  {syncBanner.type === 'error' ? (
                    <AlertCircle size={13} />
                  ) : (
                    <CheckCircle2 size={13} />
                  )}
                  <span>{syncBanner.message}</span>
                </div>
              )}

              {/* Indexed Files List */}
              <div className="sidebar-block files-block">
                <div className="section-label-row">
                  <span className="section-label">Indexed Files</span>
                  <span className="muted tiny">{documents.length}</span>
                </div>

                {documents.length === 0 ? (
                  <div className="empty-files">
                    No files found. Upload a <code>.pdf</code>, <code>.md</code>, or{' '}
                    <code>.pptx</code> to begin.
                  </div>
                ) : (
                  <ul className="file-list">
                    {documents.map((doc) => (
                      <li key={doc.name} className="file-item">
                        <div className="file-item-top">
                          <FileText size={13} className="file-icon" />
                          <span className="file-name" title={doc.name}>
                            {doc.name}
                          </span>
                          <span className={`file-ext-badge ${doc.type}`}>
                            {(doc.extension || '.doc').replace('.', '').toUpperCase()}
                          </span>
                        </div>
                        <div className="file-item-meta">
                          <span>{formatFileSize(doc.size_bytes)}</span>
                          <span>·</span>
                          <span>
                            {doc.stagedInDemo
                              ? 'Demo staged'
                              : typeof doc.chunks === 'number'
                                ? `${doc.chunks} chunks`
                                : 'Pending sync'}
                          </span>
                          {doc.indexed && (
                            <CheckCircle2
                              size={11}
                              className="file-ok"
                              title="Indexed in vector store"
                            />
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </aside>

          {/* CENTER PANEL: Query Console */}
          <section className="panel panel-center" aria-label="Query Console">
            <div className="panel-header">
              <div className="panel-header-title">
                <Sparkles size={14} className="panel-icon" />
                <span>Query Console</span>
              </div>
              {messages.length > 0 && (
                <button type="button" className="btn-link" onClick={handleClearChat}>
                  New Session
                </button>
              )}
            </div>

            <div className="chat-scroll">
              {messages.length === 0 ? (
                <div className="welcome-view">
                  <div className="welcome-badge">
                    <Database size={14} /> Hybrid RAG · Strict Citation Mode
                  </div>
                  <h2>Ask across your enterprise knowledge base</h2>
                  <p>
                    Every answer runs through BM25 + ChromaDB retrieval and Cross-Encoder
                    re-ranking. Click any inline <code>[1]</code> citation to inspect the exact
                    retrieved passage and relevance score.
                  </p>

                  <div className="suggested-grid">
                    {SUGGESTED_QUESTIONS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="suggested-card"
                        onClick={() => submitQuery(item.query)}
                      >
                        <div className="suggested-card-top">
                          <span className="suggested-label">{item.label}</span>
                          <ChevronRight size={14} className="suggested-arrow" />
                        </div>
                        <span className="suggested-query">{item.query}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="messages-list">
                  {messages.map((msg) => (
                    <article
                      key={msg.id}
                      className={`msg-row ${msg.role} ${msg.isError ? 'error' : ''}`}
                    >
                      <div className="msg-label">
                        {msg.role === 'user' ? 'You' : 'Ask My Docs'}
                        {msg.isDemo && <span className="tiny-tag">Demo</span>}
                      </div>

                      <div className="msg-bubble">
                        {msg.isError ? (
                          <div className="msg-error">
                            <AlertCircle size={15} />
                            <span>{msg.content}</span>
                          </div>
                        ) : msg.role === 'user' ? (
                          <p className="user-text">{msg.content}</p>
                        ) : (
                          <>
                            <AnswerMarkdown
                              content={msg.content}
                              evidence={msg.evidence}
                              activeCitationId={selectedCitationId}
                              onCitationClick={handleCitationSelect}
                            />
                            {msg.isStreaming && <span className="stream-cursor" aria-hidden="true" />}
                          </>
                        )}
                      </div>

                      {msg.role === 'bot' && !msg.isError && (msg.execTime || msg.evidence?.length > 0) && (
                        <div className="msg-meta-bar">
                          {typeof msg.execTime === 'number' && (
                            <span className="meta-chip">
                              <Clock size={11} /> {msg.execTime.toFixed(2)}s
                            </span>
                          )}
                          {msg.evidence?.length > 0 && (
                            <div className="citation-pills">
                              {msg.evidence.map((ev) => (
                                <button
                                  key={`pill-${msg.id}-${ev.id}`}
                                  type="button"
                                  className={`citation-chip ${
                                    selectedCitationId === ev.id &&
                                    inspectorEvidence === msg.evidence
                                      ? 'active'
                                      : ''
                                  }`}
                                  onClick={() => handleCitationSelect(ev.id, msg.evidence)}
                                >
                                  [{ev.id}] {ev.source_file.split('/').pop()}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  ))}

                  {isLoading && (
                    <div className="msg-row bot">
                      <div className="msg-label">Ask My Docs</div>
                      <div className="msg-bubble loading-bubble">
                        <Loader2 size={14} className="spin-icon accent-text" />
                        <span>Running BM25 + vector retrieval and cross-encoder re-ranking…</span>
                      </div>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* Quick Prompt Strip when chatting */}
            {messages.length > 0 && (
              <div className="quick-prompts">
                {SUGGESTED_QUESTIONS.slice(0, 3).map((item) => (
                  <button
                    key={`quick-${item.id}`}
                    type="button"
                    className="quick-chip"
                    onClick={() => submitQuery(item.query)}
                    disabled={isLoading}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {/* Composer */}
            <div className="composer-wrap">
              <div className="composer">
                <textarea
                  ref={inputRef}
                  className="composer-input"
                  placeholder={
                    mode === 'demo'
                      ? 'Ask about hybrid retrieval, encryption policy, latency SLOs…'
                      : 'Ask a question across your indexed documents…'
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  rows={1}
                />
                <button
                  type="button"
                  className="composer-send"
                  onClick={() => submitQuery(input)}
                  disabled={!input.trim() || isLoading}
                  aria-label="Send query"
                >
                  <Send size={15} />
                </button>
              </div>
              <div className="composer-foot">
                <span>
                  Enter to send · Shift + Enter for newline · Strict grounding enabled
                </span>
                <span className="mono">{mode === 'demo' ? 'sample corpus' : API_BASE_URL}</span>
              </div>
            </div>
          </section>

          {/* RIGHT PANEL: Source Citations Inspector */}
          <CitationInspector
            evidence={inspectorEvidence}
            selectedId={selectedCitationId}
            onSelect={(id) => setSelectedCitationId(id)}
          />
        </main>
      )}
    </div>
  );
}

export default App;
