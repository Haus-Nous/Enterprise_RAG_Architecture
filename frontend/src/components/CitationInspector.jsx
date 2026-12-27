import { FileText, Hash, Layers, Sparkles, BookOpen } from 'lucide-react';

const formatPercent = (score) => {
  if (typeof score !== 'number' || Number.isNaN(score)) return '—';
  const clamped = Math.max(0, Math.min(1, score));
  return `${(clamped * 100).toFixed(1)}%`;
};

const scoreTier = (score) => {
  if (score >= 0.85) return 'high';
  if (score >= 0.65) return 'mid';
  return 'low';
};

export default function CitationInspector({ evidence = [], selectedId = null, onSelect }) {
  const activeCitation =
    evidence.find((item) => item.id === selectedId) || evidence[0] || null;

  return (
    <aside className="panel panel-right" aria-label="Source Citations Inspector">
      <div className="panel-header">
        <div className="panel-header-title">
          <BookOpen size={14} className="panel-icon" />
          <span>Citations Inspector</span>
        </div>
        {evidence.length > 0 && (
          <span className="pill pill-neutral">{evidence.length} chunks</span>
        )}
      </div>

      <div className="panel-scroll">
        {!activeCitation ? (
          <div className="inspector-empty">
            <div className="inspector-empty-icon">
              <Sparkles size={18} />
            </div>
            <h3>Click any inline citation</h3>
            <p>
              Select a badge like <span className="inline-badge-sample">[1]</span> or{' '}
              <span className="inline-badge-sample">[2]</span> in an answer to inspect the
              exact retrieved passage, page metadata, chunk ID, and cross-encoder relevance
              score.
            </p>
          </div>
        ) : (
          <div className="inspector-body">
            {/* Citation Selector Strip */}
            <div className="citation-tabs" role="tablist" aria-label="Retrieved citations">
              {evidence.map((item) => {
                const isActive = item.id === activeCitation.id;
                return (
                  <button
                    key={`${item.chunk_id}-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`citation-tab ${isActive ? 'active' : ''}`}
                    onClick={() => onSelect(item.id)}
                  >
                    [{item.id}]
                  </button>
                );
              })}
            </div>

            {/* Active Citation Detail Card */}
            <div className="inspector-card active">
              <div className="inspector-card-top">
                <div className="inspector-source">
                  <FileText size={14} className="accent-text" />
                  <span className="mono-filename" title={activeCitation.source_file}>
                    {activeCitation.source_file.split('/').pop()}
                  </span>
                </div>
                <span className={`score-badge ${scoreTier(activeCitation.similarity_score)}`}>
                  {formatPercent(activeCitation.similarity_score)}
                </span>
              </div>

              <div className="score-bar-track" aria-hidden="true">
                <div
                  className={`score-bar-fill ${scoreTier(activeCitation.similarity_score)}`}
                  style={{
                    width: `${Math.max(4, Math.min(100, (activeCitation.similarity_score || 0) * 100))}%`,
                  }}
                />
              </div>

              <div className="inspector-meta-grid">
                <div className="meta-item">
                  <span className="meta-label">
                    <Hash size={11} /> Chunk ID
                  </span>
                  <span className="meta-value mono">{activeCitation.chunk_id || `c${activeCitation.id}`}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-label">
                    <Layers size={11} /> Page / Type
                  </span>
                  <span className="meta-value">
                    {activeCitation.page ? `p.${activeCitation.page} · ` : ''}
                    {(activeCitation.doc_type || 'doc').toUpperCase()}
                  </span>
                </div>
                {typeof activeCitation.raw_score === 'number' && (
                  <div className="meta-item">
                    <span className="meta-label">Rerank Logit</span>
                    <span className="meta-value mono">{activeCitation.raw_score.toFixed(2)}</span>
                  </div>
                )}
                <div className="meta-item">
                  <span className="meta-label">Citation Ref</span>
                  <span className="meta-value mono">[{activeCitation.id}]</span>
                </div>
              </div>

              <div className="snippet-block">
                <div className="snippet-label">Retrieved Evidence Snippet</div>
                <blockquote className="snippet-text">{activeCitation.content}</blockquote>
              </div>
            </div>

            {/* Other Retrieved Chunks Quick List */}
            {evidence.length > 1 && (
              <div className="other-chunks">
                <div className="section-label">All Retrieved Passages</div>
                <div className="chunk-list">
                  {evidence.map((item) => {
                    const isActive = item.id === activeCitation.id;
                    return (
                      <button
                        key={`list-${item.chunk_id}-${item.id}`}
                        type="button"
                        className={`chunk-list-item ${isActive ? 'active' : ''}`}
                        onClick={() => onSelect(item.id)}
                      >
                        <div className="chunk-list-head">
                          <span className="chunk-ref">[{item.id}]</span>
                          <span className="chunk-file">{item.source_file.split('/').pop()}</span>
                          <span className="chunk-score">
                            {formatPercent(item.similarity_score)}
                          </span>
                        </div>
                        <p className="chunk-preview">
                          {item.content.slice(0, 110)}
                          {item.content.length > 110 ? '…' : ''}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
