import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../context/ToastContext';
import { SearchIcon, ShieldIcon, CompassIcon, TerminalIcon, InfoCircleIcon, FileTextIcon, DatabaseIcon } from '../components/Icons';

const GUIDES = [
  {
    id: 'g-1',
    title: 'Approve a sensitive column',
    desc: 'Review scanned columns, confirm PII type, or classify unknown fields.',
    icon: ShieldIcon,
    path: '/classification',
  },
  {
    id: 'g-2',
    title: 'Connect a read-only database',
    desc: 'Add PostgreSQL, MySQL, or SQLite connections with SSL and test checks.',
    icon: DatabaseIcon,
    path: '/connections',
  },
  {
    id: 'g-3',
    title: 'How automatic discovery works',
    desc: 'Scan schemas for Aadhaar, PAN, Email, Phone, and Card patterns.',
    icon: CompassIcon,
    path: '/discovery',
  },
  {
    id: 'g-4',
    title: 'Run queries with dynamic masking',
    desc: 'Write SELECT queries on approved datasets without exposing customer PII.',
    icon: TerminalIcon,
    path: '/query',
  },
  {
    id: 'g-5',
    title: 'Understand Explain My Mask',
    desc: 'Inspect why a column is masked, hashed, or hidden for your role.',
    icon: InfoCircleIcon,
    path: '/explain',
  },
  {
    id: 'g-6',
    title: 'Verify baseline audit logs',
    desc: 'Compare database counts against signed audit baselines.',
    icon: FileTextIcon,
    path: '/audit',
  },
];

export default function HelpCenterPage() {
  const [query, setQuery] = useState('approve a column');
  const { showToast } = useToast();
  const navigate = useNavigate();

  const q = query.trim().toLowerCase();
  const visibleGuides = GUIDES.filter(
    (g) => !q || g.title.toLowerCase().includes(q) || g.desc.toLowerCase().includes(q)
  );

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Help Center</h1>
          <div className="ml-page-sub">Guides for configuring connections, approvals, masking rules, and compliance audits.</div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, maxWidth: 520 }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <SearchIcon
            size={17}
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#5F6B7E' }}
          />
          <input
            className="in"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search help articles..."
            style={{ paddingLeft: 38 }}
          />
        </div>
        {query && (
          <button type="button" className="btn sec" onClick={() => setQuery('')}>
            Clear
          </button>
        )}
      </div>

      <div className="ml-grid-3">
        {(visibleGuides.length > 0 ? visibleGuides : GUIDES).map((g) => {
          const IconComp = g.icon;
          return (
            <div
              key={g.id}
              className="bx"
              style={{
                padding: '20px 22px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 14,
              }}
            >
              <div>
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 9,
                    background: '#EAF0FB',
                    color: '#0B1F4B',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: 12,
                  }}
                >
                  <IconComp size={18} />
                </div>
                <h2 className="t" style={{ marginBottom: 6 }}>{g.title}</h2>
                <div style={{ fontSize: 13.5, color: '#5F6B7E', lineHeight: 1.5 }}>{g.desc}</div>
              </div>
              <button
                type="button"
                onClick={() => navigate(g.path)}
                style={{
                  border: 0,
                  background: 'transparent',
                  color: '#2457D6',
                  fontWeight: 600,
                  fontSize: 13.5,
                  cursor: 'pointer',
                  padding: 0,
                  textAlign: 'left',
                }}
              >
                Read guide →
              </button>
            </div>
          );
        })}
      </div>

      <div className="ml-banner-info" style={{ padding: '18px 22px' }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 3 }}>Still need help?</div>
          <div style={{ color: '#5F6B7E', fontSize: 13.5 }}>
            Contact First National Bank Data Security Desk or replay the interactive workspace tour.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn sec"
            onClick={() => showToast('Support ticket drafted for security-desk@bank.com')}
          >
            Email support
          </button>
          <button
            type="button"
            className="btn pri"
            onClick={() => {
              showToast('Interactive product tour started on Overview');
              navigate('/overview');
            }}
          >
            Start the product tour
          </button>
        </div>
      </div>
    </>
  );
}

