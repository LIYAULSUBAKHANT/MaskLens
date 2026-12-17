import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, ShieldIcon } from '../components/Icons';

export default function ConnectionWizardPage() {
  const navigate = useNavigate();

  return (
    <>
      <div>
        <button
          type="button"
          className="btn sec"
          style={{ height: 34, padding: '0 12px' }}
          onClick={() => navigate('/connections')}
        >
          <ArrowLeftIcon size={15} />
          <span>Back to Connections</span>
        </button>
      </div>

      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Server-Allowlisted Adapter Configuration</h1>
          <div className="ml-page-sub">
            MaskLens rejects client-supplied database credentials by policy.
          </div>
        </div>
      </div>

      <div className="bx" style={{ padding: '24px 26px', maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ShieldIcon size={20} style={{ color: '#0B1F4B' }} />
          <h2 className="t" style={{ margin: 0 }}>Why credentials are not accepted from the browser</h2>
        </div>
        <div style={{ fontSize: 14, color: '#3B475C', lineHeight: 1.65 }}>
          To prevent SSRF, arbitrary file reads, or writable database exposure, MaskLens only connects to read-only
          SQLite, PostgreSQL, and MySQL targets registered in the server environment allowlist (<span className="m">backend/.env</span>).
        </div>
        <div style={{ padding: 14, borderRadius: 8, background: '#F8FAFC', border: '1px solid #E3E8EF', fontSize: 13 }} className="m">
          Default SQLite: saffron_bank (readonly: true)
          <br />
          Optional PostgreSQL: MASKLENS_PG_ENABLED=true, PG_CONNECTION_ID, PG_HOST, PG_USER (read-only)
          <br />
          Optional MySQL: MASKLENS_MYSQL_ENABLED=true, MYSQL_CONNECTION_ID, MYSQL_HOST, MYSQL_USER (read-only)
        </div>
        <div>
          <button type="button" className="btn pri" onClick={() => navigate('/connections')}>
            Return to Adapter Registry
          </button>
        </div>
      </div>
    </>
  );
}
