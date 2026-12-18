import React, { useEffect, useState } from 'react';
import { MaskBadge, Modal } from '../ui/SharedUI';

export function useElapsedSeconds(active) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) {
      setSeconds(0);
      return undefined;
    }
    const started = Date.now();
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [active]);
  return seconds;
}

export function formatSentinelErrorMessage(err) {
  const status = err?.response?.status;
  const backendMsg = err?.response?.data?.message || err?.message;
  if (status === 401) {
    return 'Session expired or authentication required. Please sign in again.';
  }
  if (status === 403) {
    return backendMsg || 'You do not have permission to perform this SentinelAI action.';
  }
  if (status === 422) {
    return backendMsg || 'Request parameters were rejected by backend validation.';
  }
  if (status === 502) {
    return backendMsg || 'Local AI model returned output that failed strict schema validation.';
  }
  if (status === 503) {
    return (
      backendMsg || 'Service is currently unavailable (fail-closed). No fallback data was returned.'
    );
  }
  if (status === 504) {
    return (
      backendMsg || 'Local AI analysis timed out (fail-closed). Retry with a narrower focus table.'
    );
  }
  return backendMsg || 'Request failed safely.';
}

/**
 * Reusable contextual investigation modal consistent with MaskLens SharedUI.
 * Explicitly separates Verified Facts, AI-Generated Interpretation, and Recommended Actions.
 */
export default function InvestigationPanel({
  open,
  onClose,
  title,
  subtitle,
  verifiedFacts = [],
  loading = false,
  elapsedSeconds = 0,
  error = '',
  onRetry,
  analysis = null,
  footer = null,
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth={720} footer={footer}>
      {subtitle && (
        <div style={{ fontSize: 13, color: '#5F6B7E', marginBottom: 14 }}>{subtitle}</div>
      )}

      {verifiedFacts.length > 0 && (
        <div
          style={{
            border: '1px solid #E5EAF1',
            borderRadius: 8,
            padding: '12px 14px',
            background: '#F8FAFC',
            marginBottom: 14,
          }}
        >
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: 0.4,
              color: '#475467',
              marginBottom: 8,
            }}
          >
            Verified Facts (Authoritative Backend State)
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 10,
            }}
          >
            {verifiedFacts.map((fact) => (
              <div key={fact.label}>
                <div style={{ fontSize: 11.5, color: '#5F6B7E' }}>{fact.label}</div>
                <div
                  className="m"
                  style={{ fontSize: 12.5, fontWeight: 600, color: '#0F1B33', marginTop: 2 }}
                >
                  {fact.value ?? '—'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading && (
        <div
          role="status"
          aria-live="polite"
          style={{
            border: '1px solid #D0E1FD',
            background: '#F4F8FF',
            borderRadius: 8,
            padding: '14px 16px',
            fontSize: 13,
            color: '#1D4ED8',
            marginBottom: 12,
          }}
        >
          <div style={{ fontWeight: 600 }}>Running live SentinelAI investigation...</div>
          <div style={{ color: '#475467', marginTop: 4 }}>
            Elapsed time: <span className="m">{elapsedSeconds}s</span>. Local model inference runs
            synchronously against metadata only (zero raw PII transmitted).
          </div>
        </div>
      )}

      {!loading && error && (
        <div
          className="ml-banner-red"
          style={{
            marginBottom: 12,
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <span>{error}</span>
          {onRetry && (
            <button
              type="button"
              className="btn sec"
              style={{ height: 30, padding: '0 10px', fontSize: 12 }}
              onClick={onRetry}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {!loading && !error && analysis && (
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={{ border: '1px solid #E5EAF1', borderRadius: 8, padding: '12px 14px' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                marginBottom: 8,
                flexWrap: 'wrap',
              }}
            >
              <div
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: 0.4,
                  color: '#475467',
                }}
              >
                AI-Generated Interpretation
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {analysis.modelUsed && (
                  <span className="m" style={{ fontSize: 11.5, color: '#5F6B7E' }}>
                    Model: {analysis.modelUsed}
                  </span>
                )}
                {analysis.result?.overallRiskLevel && (
                  <MaskBadge mode={analysis.result.overallRiskLevel} />
                )}
              </div>
            </div>
            <div style={{ fontSize: 13.5, color: '#0F1B33', lineHeight: 1.5 }}>
              {analysis.result?.summary}
            </div>
            {Array.isArray(analysis.toolTrace) && analysis.toolTrace.length > 0 && (
              <div style={{ marginTop: 10, fontSize: 12, color: '#5F6B7E' }}>
                Allowlisted tools called:{' '}
                <span className="m">
                  {analysis.toolTrace
                    .map((t) => `${t.toolName}(${t.ok ? 'ok' : 'err'})`)
                    .join(', ')}
                </span>
              </div>
            )}
          </div>

          {Array.isArray(analysis.result?.findings) && analysis.result.findings.length > 0 && (
            <div style={{ border: '1px solid #E5EAF1', borderRadius: 8, overflow: 'hidden' }}>
              <div
                style={{
                  padding: '10px 14px',
                  background: '#F8FAFC',
                  fontSize: 11.5,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: 0.4,
                  color: '#475467',
                  borderBottom: '1px solid #E5EAF1',
                }}
              >
                Findings &amp; Recommended Actions ({analysis.result.findings.length})
              </div>
              {analysis.result.findings.map((f, idx) => (
                <div
                  key={`${f.tableName}.${f.columnName}-${idx}`}
                  style={{
                    padding: '10px 14px',
                    borderTop: idx === 0 ? 'none' : '1px solid #EEF1F6',
                    fontSize: 12.5,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span className="m" style={{ fontWeight: 600 }}>
                      {f.tableName}.{f.columnName}
                    </span>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span style={{ fontSize: 11.5, color: '#5F6B7E' }}>{f.category}</span>
                      <MaskBadge mode={f.severity} />
                    </div>
                  </div>
                  <div style={{ color: '#475467', marginTop: 4 }}>{f.evidenceSummary}</div>
                  <div style={{ color: '#0F1B33', marginTop: 4 }}>
                    <b>Recommended action:</b> {f.recommendedAction}
                  </div>
                </div>
              ))}
            </div>
          )}

          {Array.isArray(analysis.result?.assumptions) &&
            analysis.result.assumptions.length > 0 && (
              <div style={{ fontSize: 12, color: '#5F6B7E' }}>
                <b>Assumptions / uncertainty:</b> {analysis.result.assumptions.join(' · ')}
              </div>
            )}
        </div>
      )}

      {!loading && !error && !analysis && (
        <div style={{ fontSize: 13, color: '#5F6B7E', padding: '12px 0' }}>
          No investigation results loaded yet.
        </div>
      )}
    </Modal>
  );
}
