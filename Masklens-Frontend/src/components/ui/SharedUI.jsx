import React from 'react';
import { useNavigate } from 'react-router-dom';
import { CloseIcon, CheckIcon, ShieldIcon, SearchIcon } from '../Icons';
import { ROLE_META } from '../../permissions/rbac';

export function Modal({ open, onClose, title, subtitle, children, footer, maxWidth = 480 }) {
  if (!open) return null;
  return (
    <div
      className="ml-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="ml-modal" style={{ maxWidth }}>
        <div
          style={{
            padding: '18px 22px',
            borderBottom: '1px solid #EEF1F6',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#0F1B33' }}>{title}</h2>
            {subtitle && (
              <div style={{ fontSize: 13, color: '#5F6B7E', marginTop: 4 }}>{subtitle}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            style={{
              background: '#fff',
              border: '1px solid #E3E8EF',
              borderRadius: 8,
              width: 32,
              height: 32,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: '#3B475C',
            }}
          >
            <CloseIcon size={16} />
          </button>
        </div>
        <div style={{ padding: '20px 22px', overflowY: 'auto' }}>{children}</div>
        {footer && (
          <div
            style={{
              padding: '14px 22px',
              borderTop: '1px solid #EEF1F6',
              background: '#F8FAFC',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 10,
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer }) {
  if (!open) return null;
  return (
    <div
      className="ml-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="ml-drawer">
        <div
          style={{
            padding: '18px 24px',
            borderBottom: '1px solid #EEF1F6',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{title}</h2>
            {subtitle && (
              <div style={{ fontSize: 13, color: '#5F6B7E', marginTop: 3 }}>{subtitle}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            style={{
              background: '#fff',
              border: '1px solid #E3E8EF',
              borderRadius: 8,
              width: 32,
              height: 32,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: '#3B475C',
            }}
          >
            <CloseIcon size={16} />
          </button>
        </div>
        <div style={{ padding: '20px 24px', flex: 1, overflowY: 'auto' }}>{children}</div>
        {footer && (
          <div
            style={{
              padding: '14px 24px',
              borderTop: '1px solid #EEF1F6',
              background: '#F8FAFC',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 10,
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => !disabled && onChange?.(!checked)}
      className={`tg ${checked ? 'on' : 'off'}`}
      style={{ opacity: disabled ? 0.55 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}
    >
      <i />
    </button>
  );
}

export function Checkbox({ checked, onChange, ariaLabel }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange?.(!checked)}
      className={`ck ${checked ? 'checked' : ''}`}
      style={{ padding: 0 }}
    >
      {checked && <CheckIcon size={12} />}
    </button>
  );
}

export function StatusDot({ label, color = '#16A34A' }) {
  return (
    <span className="s">
      <i style={{ background: color }} />
      <span>{label}</span>
    </span>
  );
}

export function MaskBadge({ mode }) {
  const styles = {
    Full: { background: '#E9F7EF', color: '#0F6A43' },
    Visible: { background: '#E9F7EF', color: '#0F6A43' },
    Allowed: { background: '#E9F7EF', color: '#0F6A43' },
    Completed: { background: '#E9F7EF', color: '#0F6A43' },
    Healthy: { background: '#E9F7EF', color: '#0F6A43' },
    Approved: { background: '#E9F7EF', color: '#0F6A43' },
    Ready: { background: '#E9F7EF', color: '#0F6A43' },
    Partial: { background: '#FFF4E5', color: '#92400E' },
    'Needs review': { background: '#FEF3C7', color: '#92400E' },
    Pending: { background: '#FEF3C7', color: '#92400E' },
    Medium: { background: '#FEF3C7', color: '#92400E' },
    Slow: { background: '#FEF3C7', color: '#92400E' },
    Hashed: { background: '#F3F0FF', color: '#5B21B6' },
    Masked: { background: '#F3F0FF', color: '#5B21B6' },
    Redacted: { background: '#FDECEC', color: '#B42318' },
    Blocked: { background: '#FDECEC', color: '#B42318' },
    Rejected: { background: '#FDECEC', color: '#B42318' },
    High: { background: '#FDECEC', color: '#B42318' },
    Critical: { background: '#FDECEC', color: '#B42318' },
    Denied: { background: '#FDECEC', color: '#B42318' },
    Updated: { background: '#EAF0FB', color: '#1E40AF' },
    Low: { background: '#EEF1F6', color: '#3B475C' },
    Info: { background: '#EEF1F6', color: '#3B475C' },
    Resolved: { background: '#E9F7EF', color: '#0F6A43' },
    Open: { background: '#FEF3C7', color: '#92400E' },
    'In Progress': { background: '#EAF0FB', color: '#1E40AF' },
    Flagged: { background: '#FDECEC', color: '#B42318' },
    Active: { background: '#E9F7EF', color: '#0F6A43' },
    Inactive: { background: '#EEF1F6', color: '#5F6B7E' },
    ALLOW: { background: '#E9F7EF', color: '#0F6A43' },
    ALLOWED: { background: '#E9F7EF', color: '#0F6A43' },
    APPROVED: { background: '#E9F7EF', color: '#0F6A43' },
    ACTIVE: { background: '#E9F7EF', color: '#0F6A43' },
    SUCCESS: { background: '#E9F7EF', color: '#0F6A43' },
    VALID: { background: '#E9F7EF', color: '#0F6A43' },
    PUBLIC: { background: '#E9F7EF', color: '#0F6A43' },
    COMPLETED: { background: '#E9F7EF', color: '#0F6A43' },
    HIGH: { background: '#FDECEC', color: '#B42318' },
    MASK: { background: '#F3F0FF', color: '#5B21B6' },
    CHANGED: { background: '#EAF0FB', color: '#1E40AF' },
    DRAFT: { background: '#EAF0FB', color: '#1E40AF' },
    FINANCIAL_CONFIDENTIAL: { background: '#FFF4E5', color: '#92400E' },
    PENDING: { background: '#FEF3C7', color: '#92400E' },
    PENDING_REVIEW: { background: '#FEF3C7', color: '#92400E' },
    MEDIUM: { background: '#FEF3C7', color: '#92400E' },
    DENY: { background: '#FDECEC', color: '#B42318' },
    REJECTED: { background: '#FDECEC', color: '#B42318' },
    FAILURE: { background: '#FDECEC', color: '#B42318' },
    INVALID: { background: '#FDECEC', color: '#B42318' },
    QUARANTINED: { background: '#FDECEC', color: '#B42318' },
    PII_HIGH: { background: '#FDECEC', color: '#B42318' },
    REVOKED: { background: '#FDECEC', color: '#B42318' },
    EXPIRED: { background: '#EEF1F6', color: '#5F6B7E' },
    DISABLED: { background: '#EEF1F6', color: '#5F6B7E' },
    LOW: { background: '#EEF1F6', color: '#3B475C' },
    EMPTY: { background: '#EEF1F6', color: '#5F6B7E' },
  };
  const st = styles[mode] || { background: '#EEF1F6', color: '#3B475C' };
  return (
    <span className="tech" style={st}>
      {mode}
    </span>
  );
}

export function Pagination({ total, page, pageSize, onPageChange }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '12px 22px',
        borderTop: '1px solid #EEF1F6',
        fontSize: 13,
        color: '#5F6B7E',
        flexWrap: 'wrap',
        gap: 10,
      }}
    >
      <span>
        Showing {start}–{end} of {total}
      </span>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <button
          type="button"
          className="btn sec"
          style={{ height: 30, padding: '0 10px', fontSize: 12.5 }}
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </button>
        <span style={{ padding: '0 6px', fontWeight: 600, color: '#0F1B33' }}>
          Page {page} of {totalPages}
        </span>
        <button
          type="button"
          className="btn sec"
          style={{ height: 30, padding: '0 10px', fontSize: 12.5 }}
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function SearchCommandModal({ open, onClose, items }) {
  const [query, setQuery] = React.useState('');
  const navigate = useNavigate();

  React.useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = (items || []).filter(
    (it) =>
      !q ||
      it.title.toLowerCase().includes(q) ||
      it.subtitle.toLowerCase().includes(q) ||
      it.category.toLowerCase().includes(q)
  );

  return (
    <div
      className="ml-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Search screens"
      style={{ alignItems: 'flex-start', paddingTop: 90 }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ml-modal" style={{ maxWidth: 560 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 16px',
            borderBottom: '1px solid #EEF1F6',
          }}
        >
          <SearchIcon size={18} style={{ color: '#5F6B7E' }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tables, columns, users, policies, or screens..."
            style={{
              flex: 1,
              border: 0,
              outline: 0,
              fontSize: 14,
              color: '#0F1B33',
              background: 'transparent',
            }}
          />
          <span className="kb">ESC</span>
        </div>
        <div style={{ maxHeight: 360, overflowY: 'auto', padding: '8px' }}>
          {filtered.length === 0 ? (
            <div
              style={{
                padding: '24px 16px',
                textAlign: 'center',
                color: '#5F6B7E',
                fontSize: 13.5,
              }}
            >
              No matching tables, columns, or users found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.slice(0, 12).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  navigate(item.path);
                  onClose();
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 12px',
                  border: 0,
                  background: 'transparent',
                  borderRadius: 8,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = '#F4F7FC')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              >
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: '#0F1B33' }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: 12, color: '#5F6B7E', marginTop: 2 }}>
                    {item.subtitle}
                  </div>
                </div>
                <span className="tech badge-neutral" style={{ fontSize: 11.5 }}>
                  {item.category}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// Matches A5.dc.html Access Denied screen verbatim
export function AccessDeniedView({ pageTitle = 'User Management', roleId }) {
  const navigate = useNavigate();
  const roleLabel = ROLE_META[roleId]?.label || 'Your role';
  return (
    <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 48 }}>
      <div
        className="bx"
        style={{
          maxWidth: 520,
          width: '100%',
          padding: '36px 32px',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 14,
        }}
      >
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: '50%',
            background: '#FDECEC',
            color: '#B42318',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <ShieldIcon size={24} />
        </div>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>
          You do not have access to {pageTitle}
        </h1>
        <div style={{ fontSize: 14, color: '#5F6B7E', lineHeight: 1.6 }}>
          Your current role (<b>{roleLabel}</b>) cannot open this screen. Ask your Security
          Administrator if your duties have changed.
        </div>
        <div
          style={{
            display: 'flex',
            gap: 10,
            marginTop: 8,
            flexWrap: 'wrap',
            justifyContent: 'center',
          }}
        >
          <button type="button" className="btn sec" onClick={() => navigate('/overview')}>
            Go to Overview
          </button>
          <button type="button" className="btn pri" onClick={() => navigate('/access-requests')}>
            Request access
          </button>
        </div>
      </div>
    </div>
  );
}
