import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppState } from '../context/AppStateContext';
import { useToast } from '../context/ToastContext';
import { BellIcon, ShieldIcon, SlidersIcon } from '../components/Icons';
import { MaskBadge } from '../components/ui/SharedUI';

export default function NotificationsPage() {
  const { notifications, unreadNotificationCount, markAllNotificationsRead, markNotificationRead } = useAppState();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [tab, setTab] = useState('All');

  const filtered = notifications.filter((n) => {
    if (tab === 'Unread') return n.unread;
    if (tab === 'Security') return n.category === 'Security';
    if (tab === 'System') return n.category === 'System';
    return true;
  });

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Notifications</h1>
          <div className="ml-page-sub">Alerts about security events, access requests, and schema scans.</div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            type="button"
            className="btn sec"
            onClick={() => {
              markAllNotificationsRead();
              showToast('All notifications marked as read');
            }}
          >
            Mark all as read
          </button>
          <button type="button" className="btn sec" onClick={() => navigate('/settings?tab=Notifications')}>
            <SlidersIcon size={16} />
            <span>Notification settings</span>
          </button>
        </div>
      </div>

      <div className="ml-tabs">
        {[
          { key: 'All', label: 'All' },
          { key: 'Unread', label: `Unread (${unreadNotificationCount})` },
          { key: 'Security', label: 'Security' },
          { key: 'System', label: 'System' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`ml-tab ${tab === t.key ? 'active' : ''}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="bx">
        {filtered.length === 0 ? (
          <div style={{ padding: '36px 24px', textAlign: 'center', color: '#5F6B7E' }}>
            No notifications in this view.
          </div>
        ) : (
          filtered.map((n, idx) => (
            <div
              key={n.id}
              style={{
                padding: '16px 22px',
                borderTop: idx === 0 ? 0 : '1px solid #EEF1F6',
                background: n.unread ? '#F8FAFF' : '#fff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 16,
              }}
            >
              <button
                type="button"
                onClick={() => markNotificationRead(n.id)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  gap: 14,
                  alignItems: 'flex-start',
                  textAlign: 'left',
                  background: 'transparent',
                  border: 0,
                  padding: 0,
                  cursor: 'pointer',
                  font: 'inherit',
                  color: 'inherit',
                }}
              >
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 8,
                    background: n.category === 'Security' ? '#FDECEC' : '#EAF0FB',
                    color: n.category === 'Security' ? '#B42318' : '#0B1F4B',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flex: 'none',
                  }}
                >
                  {n.category === 'Security' ? <ShieldIcon size={16} /> : <BellIcon size={16} />}
                </div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: n.unread ? 700 : 600, fontSize: 14 }}>{n.title}</span>
                    {n.unread && (
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: '#2457D6',
                          display: 'inline-block',
                        }}
                      />
                    )}
                  </div>
                  <div style={{ fontSize: 13.5, color: '#5F6B7E', marginTop: 3 }}>{n.detail}</div>
                  <div style={{ fontSize: 12, color: '#6B778B', marginTop: 4 }}>{n.time}</div>
                </div>
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <MaskBadge mode={n.category} />
                <button
                  type="button"
                  className="btn sec"
                  style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                  onClick={() => {
                    markNotificationRead(n.id);
                    navigate(n.link);
                  }}
                >
                  Open
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}

