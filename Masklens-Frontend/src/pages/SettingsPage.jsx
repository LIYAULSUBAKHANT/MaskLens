import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useAppState } from '../context/AppStateContext';
import { useToast } from '../context/ToastContext';
import { ROLES } from '../permissions/rbac';
import { Toggle } from '../components/ui/SharedUI';

// Implements Settings.dc.html, G4 (Security), G5 (Preferences), G6 (Database config), G7 (Audit config), G8 (Notifications)
export default function SettingsPage() {
  const { currentUser, roleId } = useAuth();
  const { settings, setSettings } = useAppState();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();

  const [tab, setTab] = useState(searchParams.get('tab') || 'Profile');

  const tabs = [
    'Profile',
    'Security',
    'Preferences',
    'Database configuration',
    'Audit configuration',
    'Notifications',
  ];

  const update = (key, val) => setSettings((prev) => ({ ...prev, [key]: val }));

  const saveNotice = (label) => showToast(`Saved ${label} settings`);

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Settings</h1>
          <div className="ml-page-sub">
            Manage personal preferences, sign-in security, database limits, audit retention, and alerts.
          </div>
        </div>
      </div>

      <div className="ml-tabs">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            className={`ml-tab ${tab === t ? 'active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'Profile' && (
        <div className="bx" style={{ padding: '24px 26px', maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h2 className="t">Personal profile</h2>
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="st-name">Full name</label>
              <input id="st-name" className="in" value={currentUser.userName} readOnly style={{ background: '#F8FAFC' }} />
            </div>
            <div>
              <label className="fl" htmlFor="st-email">Bank email</label>
              <input id="st-email" className="in" value={currentUser.email} readOnly style={{ background: '#F8FAFC' }} />
            </div>
          </div>
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="st-role">Role</label>
              <input id="st-role" className="in" value={currentUser.label} readOnly style={{ background: '#F8FAFC' }} />
            </div>
            <div>
              <label className="fl" htmlFor="st-tz">Timezone</label>
              <select id="st-tz" className="in sel-native" value={settings.timezone} onChange={(e) => update('timezone', e.target.value)}>
                <option value="Asia/Kolkata (IST)">Asia/Kolkata (IST)</option>
                <option value="UTC">UTC</option>
              </select>
            </div>
          </div>
          <div>
            <button type="button" className="btn pri" onClick={() => saveNotice('Profile')}>
              Save profile
            </button>
          </div>
        </div>
      )}

      {tab === 'Security' && (
        <div className="bx" style={{ padding: '24px 26px', maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h2 className="t">Organisation sign-in rules</h2>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 500 }}>Require two-step verification (2FA)</div>
              <div style={{ fontSize: 12.5, color: '#5F6B7E' }}>Enforce authenticator verification on every new device</div>
            </div>
            <Toggle checked={settings.requireTwoFactor} onChange={(v) => update('requireTwoFactor', v)} label="Require 2FA" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 500 }}>Restrict to bank office IP / VPN</div>
              <div style={{ fontSize: 12.5, color: '#5F6B7E' }}>Block logins outside corporate CIDR ranges</div>
            </div>
            <Toggle checked={settings.restrictOfficeIp} onChange={(v) => update('restrictOfficeIp', v)} label="Restrict IP" />
          </div>
          <div>
            <label className="fl" htmlFor="st-timeout">Idle session timeout</label>
            <select id="st-timeout" className="in sel-native" value={settings.sessionTimeout} onChange={(e) => update('sessionTimeout', e.target.value)}>
              <option value="15 minutes">15 minutes</option>
              <option value="30 minutes">30 minutes</option>
              <option value="60 minutes">60 minutes</option>
            </select>
          </div>
          <div>
            <button type="button" className="btn pri" onClick={() => saveNotice('Security')}>Save security rules</button>
          </div>
        </div>
      )}

      {tab === 'Preferences' && (
        <div className="bx" style={{ padding: '24px 26px', maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h2 className="t">Display &amp; defaults</h2>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 500 }}>Compact table density</div>
              <div style={{ fontSize: 12.5, color: '#5F6B7E' }}>Show more rows per screen in query and audit tables</div>
            </div>
            <Toggle checked={settings.compactTables} onChange={(v) => update('compactTables', v)} label="Compact table density" />
          </div>
          <div>
            <label className="fl" htmlFor="st-land">Default landing page</label>
            <select id="st-land" className="in sel-native" value={settings.defaultLanding} onChange={(e) => update('defaultLanding', e.target.value)}>
              <option value="Overview">Overview Dashboard</option>
              <option value="Role workspace">Primary Role Workspace</option>
            </select>
          </div>
          <div>
            <button type="button" className="btn pri" onClick={() => saveNotice('Preferences')}>Save preferences</button>
          </div>
        </div>
      )}

      {tab === 'Database configuration' && (
        <div className="bx" style={{ padding: '24px 26px', maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h2 className="t">Query limits &amp; automatic scanning</h2>
          {roleId !== ROLES.DBA && roleId !== ROLES.SECURITY_ADMIN && (
            <div className="ml-banner-amber">Only DBA or Security Administrator can modify database limits.</div>
          )}
          <div className="ml-grid-1-1">
            <div>
              <label className="fl" htmlFor="st-rows">Max rows per query</label>
              <input id="st-rows" className="in" value={settings.dbMaxRows} onChange={(e) => update('dbMaxRows', e.target.value)} />
            </div>
            <div>
              <label className="fl" htmlFor="st-qto">Query timeout (seconds)</label>
              <input id="st-qto" className="in" value={settings.dbQueryTimeoutSec} onChange={(e) => update('dbQueryTimeoutSec', e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Auto-scan newly added tables</span>
            <Toggle checked={settings.dbAutoScanNew} onChange={(v) => update('dbAutoScanNew', v)} label="Auto scan" />
          </div>
          <div>
            <button
              type="button"
              className="btn pri"
              disabled={roleId !== ROLES.DBA && roleId !== ROLES.SECURITY_ADMIN}
              onClick={() => saveNotice('Database configuration')}
            >
              Save database limits
            </button>
          </div>
        </div>
      )}

      {tab === 'Audit configuration' && (
        <div className="bx" style={{ padding: '24px 26px', maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h2 className="t">What is recorded &amp; retention</h2>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Record every masked customer &amp; SQL read</span>
            <Toggle checked={settings.auditRecordReads} onChange={(v) => update('auditRecordReads', v)} label="Record reads" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Record rejected &amp; out-of-branch attempts</span>
            <Toggle checked={settings.auditRecordRejected} onChange={(v) => update('auditRecordRejected', v)} label="Record rejected" />
          </div>
          <div>
            <label className="fl" htmlFor="st-ret">Audit retention period</label>
            <select id="st-ret" className="in sel-native" value={settings.auditRetentionDays} onChange={(e) => update('auditRetentionDays', e.target.value)}>
              <option value="365 days (RBI baseline)">365 days (RBI baseline)</option>
              <option value="3 years">3 years</option>
              <option value="7 years">7 years</option>
            </select>
          </div>
          <div>
            <button type="button" className="btn pri" onClick={() => saveNotice('Audit configuration')}>Save audit rules</button>
          </div>
        </div>
      )}

      {tab === 'Notifications' && (
        <div className="bx" style={{ padding: '24px 26px', maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h2 className="t">Alert preferences</h2>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>High-severity security alerts</span>
            <Toggle checked={settings.notifSecurityAlerts} onChange={(v) => update('notifSecurityAlerts', v)} label="Security alerts" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Schema discovery scan completed</span>
            <Toggle checked={settings.notifScanComplete} onChange={(v) => update('notifScanComplete', v)} label="Scan alerts" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>New access request notifications</span>
            <Toggle checked={settings.notifAccessRequests} onChange={(v) => update('notifAccessRequests', v)} label="Access requests" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Weekly summary digest</span>
            <Toggle checked={settings.notifWeeklyDigest} onChange={(v) => update('notifWeeklyDigest', v)} label="Weekly digest" />
          </div>
          <div>
            <button type="button" className="btn pri" onClick={() => saveNotice('Notification')}>Save notification preferences</button>
          </div>
        </div>
      )}
    </>
  );
}

