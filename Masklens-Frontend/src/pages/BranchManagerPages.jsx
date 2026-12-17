import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../context/ToastContext';
import { BRANCH_STAFF_ACTIVITY } from '../data/mockAudit';
import { MaskBadge } from '../components/ui/SharedUI';
import { ShieldIcon } from '../components/Icons';

// Implements M2.dc.html (Branch Reports), M3.dc.html (Staff Activity), M4.dc.html (Out-of-branch request blocked)
export function BranchReportsPage() {
  const { showToast } = useToast();
  const navigate = useNavigate();

  const reportRows = [
    { metric: 'Total masked customer lookups', today: '71', week: '412', compliance: '100%' },
    { metric: 'Aadhaar & PAN partial mask enforcement', today: '71', week: '412', compliance: '100%' },
    { metric: 'Temporary unmasked access requests', today: '1', week: '4', compliance: 'Pending' },
    { metric: 'Out-of-branch lookup attempts blocked', today: '1', week: '1', compliance: 'Blocked' },
  ];

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Branch Reports</h1>
          <div className="ml-page-sub">
            Activity and masking compliance metrics locked to <b>Chennai Main Branch</b>.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <select
            className="sel-native"
            aria-label="Branch selector"
            value="Chennai Main"
            onChange={(e) => {
              if (e.target.value !== 'Chennai Main') {
                navigate('/out-of-branch-blocked');
              }
            }}
          >
            <option value="Chennai Main">Chennai Main (Assigned)</option>
            <option value="Bengaluru South">Bengaluru South (Other branch)</option>
          </select>
          <button type="button" className="btn pri" onClick={() => showToast('Exported chennai_main_branch_report.csv')}>
            Export CSV
          </button>
        </div>
      </div>

      <div className="ml-banner-info">
        <span>Branch Manager scope is enforced on Chennai Main only. Requests for other branches are automatically blocked.</span>
      </div>

      <div className="bx ml-table-scroll">
        <div style={{ minWidth: 560 }}>
          <div className="row rh" style={{ gridTemplateColumns: '2fr .8fr .8fr .9fr' }}>
            <span>Metric</span><span>Today</span><span>Last 7 days</span><span>Status</span>
          </div>
          {reportRows.map((r) => (
            <div key={r.metric} className="row" style={{ gridTemplateColumns: '2fr .8fr .8fr .9fr' }}>
              <span style={{ fontWeight: 500 }}>{r.metric}</span>
              <span>{r.today}</span>
              <span>{r.week}</span>
              <span><MaskBadge mode={r.compliance === '100%' ? 'Completed' : r.compliance} /></span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export function StaffActivityPage() {
  const [filter, setFilter] = useState('All');
  const rows = BRANCH_STAFF_ACTIVITY.filter((r) => filter === 'All' || r.status === filter);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Staff Activity</h1>
          <div className="ml-page-sub">Monitor Chennai Main staff lookup volumes and policy blocks.</div>
        </div>
        <select className="sel-native" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter staff status">
          <option value="All">All statuses</option>
          <option value="Active">Active</option>
          <option value="Flagged">Flagged</option>
          <option value="Inactive">Inactive</option>
        </select>
      </div>

      <div className="bx ml-table-scroll">
        <div style={{ minWidth: 640 }}>
          <div className="row rh" style={{ gridTemplateColumns: '1.2fr 1.2fr .7fr .7fr .9fr .8fr' }}>
            <span>Staff member</span><span>Role</span><span>Lookups</span><span>Blocked</span><span>Last active</span><span>Status</span>
          </div>
          {rows.map((s) => (
            <div key={s.name} className="row" style={{ gridTemplateColumns: '1.2fr 1.2fr .7fr .7fr .9fr .8fr' }}>
              <span style={{ fontWeight: 600 }}>{s.name}</span>
              <span>{s.role}</span>
              <span>{s.lookups}</span>
              <span style={{ color: s.blockedAttempts > 0 ? '#B42318' : '#0F1B33', fontWeight: s.blockedAttempts > 0 ? 700 : 400 }}>
                {s.blockedAttempts}
              </span>
              <span style={{ color: '#5F6B7E' }}>{s.lastActive}</span>
              <span><MaskBadge mode={s.status} /></span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

// M4 Out-of-branch request blocked
export function OutOfBranchBlockedPage() {
  const navigate = useNavigate();
  return (
    <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 44 }}>
      <div className="bx" style={{ maxWidth: 520, width: '100%', padding: '34px 30px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
        <div style={{ width: 52, height: 52, borderRadius: '50%', background: '#FDECEC', color: '#B42318', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <ShieldIcon size={24} />
        </div>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>That branch is outside your scope</h1>
        <div style={{ fontSize: 14, color: '#5F6B7E', lineHeight: 1.6 }}>
          Your account is assigned to <b>Chennai Main</b>. Accessing customer records or reports for <b>Bengaluru South</b> or <b>Mumbai Fort</b> is blocked by branch boundary policy and recorded in the audit log.
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
          <button type="button" className="btn pri" onClick={() => navigate('/overview')}>
            Return to Chennai Main Overview
          </button>
        </div>
      </div>
    </div>
  );
}

