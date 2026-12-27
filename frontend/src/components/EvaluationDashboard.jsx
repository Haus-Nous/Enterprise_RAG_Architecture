import {
  CheckCircle2,
  Clock,
  ShieldCheck,
  Target,
  Crosshair,
  Activity,
  Info,
  Terminal,
} from 'lucide-react';

const THRESHOLDS = {
  faithfulness: 0.85,
  answer_relevancy: 0.82,
  context_precision: 0.80,
  context_recall: 0.78,
};

const formatScore = (val) => {
  if (typeof val !== 'number' || Number.isNaN(val)) return '—';
  return `${(val * 100).toFixed(1)}%`;
};

const formatLatency = (val) => {
  if (typeof val !== 'number' || Number.isNaN(val)) return '—';
  return `${val.toFixed(2)}s`;
};

export default function EvaluationDashboard({ evaluation, mode }) {
  const summary = evaluation?.summary || {};
  const details = Array.isArray(evaluation?.details) ? evaluation.details : [];
  const isDemo = Boolean(evaluation?.isDemoSnapshot || mode === 'demo');

  const kpiCards = [
    {
      key: 'faithfulness',
      label: 'Faithfulness',
      value: summary.faithfulness,
      threshold: THRESHOLDS.faithfulness,
      description: 'Answers remain grounded strictly in retrieved context.',
      icon: ShieldCheck,
    },
    {
      key: 'answer_relevancy',
      label: 'Answer Relevance',
      value: summary.answer_relevancy,
      threshold: THRESHOLDS.answer_relevancy,
      description: 'Generated responses directly address the user query.',
      icon: Target,
    },
    {
      key: 'context_precision',
      label: 'Context Precision',
      value: summary.context_precision,
      threshold: THRESHOLDS.context_precision,
      description: 'Cross-encoder ranks relevant chunks at the top.',
      icon: Crosshair,
    },
    {
      key: 'latency',
      label: 'Average Latency',
      value: summary.average_latency_seconds,
      isLatency: true,
      target: 2.2,
      description: 'End-to-end retrieval, re-ranking, and synthesis time.',
      icon: Clock,
    },
  ];

  const barMetrics = [
    { label: 'Faithfulness', value: summary.faithfulness ?? 0, threshold: THRESHOLDS.faithfulness },
    {
      label: 'Answer Relevance',
      value: summary.answer_relevancy ?? 0,
      threshold: THRESHOLDS.answer_relevancy,
    },
    {
      label: 'Context Precision',
      value: summary.context_precision ?? 0,
      threshold: THRESHOLDS.context_precision,
    },
    {
      label: 'Context Recall',
      value: summary.context_recall ?? 0,
      threshold: THRESHOLDS.context_recall,
    },
  ];

  const stageLatencies = evaluation?.stage_latencies || [
    {
      label: 'BM25 + Chroma Retrieval',
      ms: Math.round((summary.average_latency_seconds || 1.14) * 120),
      share: 12,
    },
    {
      label: 'Cross-Encoder Re-Rank',
      ms: Math.round((summary.average_latency_seconds || 1.14) * 190),
      share: 19,
    },
    {
      label: 'LLM Synthesis (Cited)',
      ms: Math.round((summary.average_latency_seconds || 1.14) * 690),
      share: 69,
    },
  ];

  return (
    <div className="eval-container">
      <div className="eval-header">
        <div>
          <div className="eval-eyebrow">
            <Activity size={13} /> Ragas Evaluation Pipeline
          </div>
          <h2>Retrieval &amp; Grounding Benchmarks</h2>
          <p className="eval-subtitle">
            Automated offline quality checks produced by <code>tests/evaluate_rag.py</code> and
            surfaced via <code>GET /api/evaluation</code>.
          </p>
        </div>

        <div className={`eval-source-badge ${isDemo ? 'demo' : 'live'}`}>
          <Info size={13} />
          <span>
            {isDemo
              ? 'Sample Benchmark Snapshot'
              : `Live Run · ${evaluation?.source || 'tests/eval_summary.json'}`}
          </span>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="kpi-grid">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          const passed = card.isLatency
            ? typeof card.value === 'number' && card.value <= card.target
            : typeof card.value === 'number' && card.value >= card.threshold;

          return (
            <div key={card.key} className="kpi-card">
              <div className="kpi-card-top">
                <span className="kpi-label">
                  <Icon size={14} className="accent-text" />
                  {card.label}
                </span>
                <span className={`pill ${passed ? 'pill-success' : 'pill-neutral'}`}>
                  {passed ? (
                    <>
                      <CheckCircle2 size={11} /> Pass
                    </>
                  ) : (
                    'Tracked'
                  )}
                </span>
              </div>

              <div className="kpi-value-row">
                <span className="kpi-value">
                  {card.isLatency ? formatLatency(card.value) : formatScore(card.value)}
                </span>
                <span className="kpi-target">
                  {card.isLatency
                    ? `Target ≤ ${card.target.toFixed(1)}s`
                    : `Gate ≥ ${(card.threshold * 100).toFixed(0)}%`}
                </span>
              </div>

              <div className="kpi-bar-track">
                <div
                  className={`kpi-bar-fill ${card.isLatency ? 'latency' : 'metric'}`}
                  style={{
                    width: card.isLatency
                      ? `${Math.min(100, Math.max(8, ((card.value || 0) / card.target) * 100))}%`
                      : `${Math.min(100, Math.max(4, (card.value || 0) * 100))}%`,
                  }}
                />
              </div>

              <p className="kpi-desc">{card.description}</p>
            </div>
          );
        })}
      </div>

      {/* Charts Row */}
      <div className="eval-charts-grid">
        <div className="eval-card">
          <div className="eval-card-header">
            <h3>Ragas Quality Scores vs. CI Thresholds</h3>
            <span className="pill pill-neutral">
              {summary.dataset_size || details.length || 0} QA pairs
            </span>
          </div>
          <div className="bar-chart">
            {barMetrics.map((metric) => {
              const pct = Math.max(0, Math.min(100, metric.value * 100));
              const gatePct = Math.max(0, Math.min(100, metric.threshold * 100));
              return (
                <div key={metric.label} className="bar-row">
                  <div className="bar-row-meta">
                    <span className="bar-label">{metric.label}</span>
                    <span className="bar-val mono">{pct.toFixed(1)}%</span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${pct}%` }} />
                    <div
                      className="bar-threshold-line"
                      style={{ left: `${gatePct}%` }}
                      title={`CI gate: ${gatePct.toFixed(0)}%`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="chart-legend">
            <span className="legend-item">
              <span className="legend-swatch fill" /> Observed score
            </span>
            <span className="legend-item">
              <span className="legend-swatch line" /> CI promotion gate
            </span>
          </div>
        </div>

        <div className="eval-card">
          <div className="eval-card-header">
            <h3>Pipeline Latency Profile</h3>
            <span className="mono eval-total-latency">
              {formatLatency(summary.average_latency_seconds)} avg
            </span>
          </div>

          <div className="stacked-latency-bar" aria-label="Latency breakdown bar">
            {stageLatencies.map((stage, idx) => (
              <div
                key={stage.label}
                className={`latency-segment seg-${idx}`}
                style={{ width: `${stage.share}%` }}
                title={`${stage.label}: ${stage.ms}ms (${stage.share}%)`}
              />
            ))}
          </div>

          <div className="latency-breakdown-list">
            {stageLatencies.map((stage, idx) => (
              <div key={stage.label} className="latency-row">
                <span className="latency-row-label">
                  <span className={`latency-dot seg-${idx}`} />
                  {stage.label}
                </span>
                <span className="mono latency-row-val">
                  {stage.ms}ms <span className="muted">({stage.share}%)</span>
                </span>
              </div>
            ))}
          </div>

          <div className="cli-hint">
            <Terminal size={13} />
            <span>
              Run live eval: <code>./tests/run_evaluation.sh</code>
            </span>
          </div>
        </div>
      </div>

      {/* Detailed Table */}
      {details.length > 0 && (
        <div className="eval-card eval-table-card">
          <div className="eval-card-header">
            <h3>Sample Evaluation Breakdown</h3>
            <span className="muted small">Showing {Math.min(details.length, 10)} queries</span>
          </div>
          <div className="table-scroll">
            <table className="eval-table">
              <thead>
                <tr>
                  <th>Evaluation Query</th>
                  <th>Faithfulness</th>
                  <th>Relevance</th>
                  <th>Precision</th>
                  <th>Recall</th>
                  <th>Latency</th>
                </tr>
              </thead>
              <tbody>
                {details.slice(0, 10).map((row, idx) => (
                  <tr key={idx}>
                    <td className="query-cell">{row.question || `Query ${idx + 1}`}</td>
                    <td className="mono">{formatScore(row.faithfulness)}</td>
                    <td className="mono">{formatScore(row.answer_relevancy)}</td>
                    <td className="mono">{formatScore(row.context_precision)}</td>
                    <td className="mono">{formatScore(row.context_recall)}</td>
                    <td className="mono">{formatLatency(row.latency_seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
