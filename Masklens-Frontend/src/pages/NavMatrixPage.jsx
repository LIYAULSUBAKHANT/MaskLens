import React from 'react';
import { MATRIX_ROLES } from '../data/mockPolicies';
import { CheckIcon } from '../components/Icons';

// Matches R1.dc.html Navigation-by-role permission reference screen
const NAV_ROWS = [
  { item: 'Overview Dashboard', roles: [true, true, true, true, true, true, true] },
  { item: 'Customer Lookup', roles: [true, false, false, false, false, false, false] },
  { item: 'Customer Profiles & Complaints', roles: [false, true, false, false, false, false, false] },
  { item: 'Branch Reports & Staff Activity', roles: [false, false, true, false, false, false, false] },
  { item: 'Approved Datasets & Query Workspace', roles: [false, false, false, true, false, false, false] },
  { item: 'Audit & Verification', roles: [false, false, false, false, true, false, true] },
  { item: 'Access History & Compliance Reports', roles: [false, false, false, false, true, false, false] },
  { item: 'Database Connections & Discovery', roles: [false, false, false, false, false, true, false] },
  { item: 'Classification Review & Masking Policies', roles: [false, false, false, false, false, false, true] },
  { item: 'Security Monitoring & User Management', roles: [false, false, false, false, false, false, true] },
  { item: 'Explain My Mask', roles: [true, true, true, true, false, false, true] },
  { item: 'Settings', roles: [true, true, true, true, true, true, true] },
];

export default function NavMatrixPage() {
  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Role-Based Navigation Matrix</h1>
          <div className="ml-page-sub">
            Exact visibility and enforcement map across all seven banking roles. Unauthorized routes return Access Denied.
          </div>
        </div>
      </div>

      <div className="bx ml-table-scroll">
        <div style={{ minWidth: 820 }}>
          <div className="row rh" style={{ gridTemplateColumns: '2.2fr repeat(7, 1fr)' }}>
            <span>Screen / Module</span>
            {MATRIX_ROLES.map((r) => (
              <span key={r.id} style={{ textAlign: 'center' }}>{r.label}</span>
            ))}
          </div>
          {NAV_ROWS.map((r) => (
            <div key={r.item} className="row" style={{ gridTemplateColumns: '2.2fr repeat(7, 1fr)' }}>
              <span style={{ fontWeight: 500 }}>{r.item}</span>
              {r.roles.map((allowed, i) => (
                <span key={i} style={{ display: 'flex', justifyContent: 'center' }}>
                  {allowed ? (
                    <span
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 6,
                        background: '#E9F7EF',
                        color: '#0F6A43',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <CheckIcon size={14} />
                    </span>
                  ) : (
                    <span style={{ color: '#9AA5B8' }}>—</span>
                  )}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

