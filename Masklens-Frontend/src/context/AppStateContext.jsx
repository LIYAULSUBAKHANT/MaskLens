import React, { createContext, useCallback, useContext, useState } from 'react';
const SAVED_QUERIES_DEFAULT = [
  {
    id: 'sq-cust-preview',
    name: 'Masked Customer Preview',
    sql: 'SELECT cust_nm, emailid, mob_no\nFROM customers\nLIMIT 10',
    updated: 'Template',
  },
];

const INITIAL_COMPLAINTS_DEFAULT = [];
const COMPLIANCE_REPORTS_DEFAULT = [];

const AppStateContext = createContext(null);

export function AppStateProvider({ children }) {
  const [connections, setConnections] = useState([]);
  const [removedConnections, setRemovedConnections] = useState([]);
  const [classifications, setClassifications] = useState([]);
  const [policyMatrix, setPolicyMatrix] = useState([]);
  const [customPolicies, setCustomPolicies] = useState([]);
  const [users, setUsers] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [queryHistory, setQueryHistory] = useState([]);
  const [savedQueries, setSavedQueries] = useState(SAVED_QUERIES_DEFAULT);
  const [auditEvents, setAuditEvents] = useState([]);
  const [accessRequests, setAccessRequests] = useState([]);
  const [complaints, setComplaints] = useState(INITIAL_COMPLAINTS_DEFAULT);
  const [reports, setReports] = useState(COMPLIANCE_REPORTS_DEFAULT);

  const [settings, setSettings] = useState({
    displayName: 'MaskLens Operator',
    timezone: 'Asia/Kolkata (IST)',
    requireTwoFactor: true,
    sessionTimeout: '30 minutes',
    restrictOfficeIp: true,
    compactTables: false,
    defaultLanding: 'Overview',
    dbMaxRows: '1000',
    dbQueryTimeoutSec: '15',
    dbAutoScanNew: true,
    dbScanSchedule: 'Daily at 02:00',
    auditRecordReads: true,
    auditRecordRejected: true,
    auditRetentionDays: '365 days (RBI baseline)',
    notifSecurityAlerts: true,
    notifScanComplete: true,
    notifAccessRequests: true,
    notifWeeklyDigest: false,
  });

  const nextRandomInt = (max) => {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return buf[0] % max;
  };

  const appendAudit = useCallback((evt) => {
    setAuditEvents((prev) => [
      {
        id: evt.id || `EVT-${10000 + nextRandomInt(89999)}`,
        when: 'Just now',
        branch: evt.branch || 'All branches',
        rowsReturned: evt.rowsReturned ?? 0,
        durationMs: evt.durationMs ?? 18,
        columnsMasked: evt.columnsMasked || [],
        trail: evt.trail || [{ time: 'Just now', label: evt.summary }],
        ...evt,
      },
      ...prev,
    ]);
  }, []);

  // Connection mutations
  const addConnection = useCallback((conn) => {
    const newConn = {
      id: `conn-${Date.now()}`,
      shortType: conn.type === 'MySQL' ? 'My' : conn.type === 'SQLite' ? 'SQ' : 'PG',
      typeBg: conn.type === 'MySQL' ? '#FFF4E5' : conn.type === 'SQLite' ? '#EEF1F6' : '#EAF0FB',
      typeColor: conn.type === 'MySQL' ? '#92400E' : conn.type === 'SQLite' ? '#3B475C' : '#1E40AF',
      status: 'Healthy',
      statusColor: '#16A34A',
      tables: 18,
      sensitiveCols: 7,
      pendingReview: 2,
      lastScan: conn.scanAfterSave ? 'Just now' : 'Not scanned yet',
      responseMs: 16,
      uptime: '100.0%',
      schedule: 'Daily at 02:00',
      autoScan: true,
      schemas: [
        {
          name: 'public',
          tables: [{ name: 'records_main', rows: '12,400', columns: 8, sensitive: 3 }],
        },
      ],
      piiBreakdown: [
        { label: 'Contact (Phone / Email)', count: 4, color: '#0E7C73' },
        { label: 'Identity (Name / DOB)', count: 3, color: '#D97706' },
      ],
      scans: conn.scanAfterSave
        ? [
            {
              id: `SCN-${410 + nextRandomInt(80)}`,
              when: 'Just now',
              trigger: 'Initial scan',
              duration: '19s',
              found: '7 sensitive',
              status: 'Completed',
            },
          ]
        : [],
      ...conn,
    };
    setConnections((prev) => [newConn, ...prev]);
    return newConn;
  }, []);

  const updateConnection = useCallback((id, patch) => {
    setConnections((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  const removeConnection = useCallback((id) => {
    setConnections((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target) {
        setRemovedConnections((r) => [
          { ...target, removedAt: 'Just now', retentionDays: 90 },
          ...r.filter((x) => x.id !== id),
        ]);
      }
      return prev.filter((c) => c.id !== id);
    });
  }, []);

  const restoreConnection = useCallback((id) => {
    setRemovedConnections((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target) {
        setConnections((c) => (c.some((x) => x.id === target.id) ? c : [target, ...c]));
      }
      return prev.filter((c) => c.id !== id);
    });
  }, []);

  // Classification mutations
  const toggleClassificationSelect = useCallback((id) => {
    setClassifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, selected: !item.selected } : item))
    );
  }, []);

  const approveClassification = useCallback(
    (id, actorName = 'Priya Nair', overrideType) => {
      setClassifications((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                status: 'Approved',
                selected: false,
                suggestedType: overrideType || item.suggestedType,
                approvedBy: actorName,
                approvedAt: 'Just now',
              }
            : item
        )
      );
      appendAudit({
        type: 'Classification',
        who: actorName,
        role: 'Security Administrator',
        target: id,
        summary: `Approved PII classification (${id})`,
        maskingApplied: 'Approved',
        status: 'Allowed',
        sql: '— Classification approval —',
      });
    },
    [appendAudit]
  );

  const approveSelectedClassifications = useCallback(
    (actorName = 'Priya Nair') => {
      let count = 0;
      setClassifications((prev) =>
        prev.map((item) => {
          if (item.status === 'Pending' && item.selected) {
            count += 1;
            return {
              ...item,
              status: 'Approved',
              selected: false,
              approvedBy: actorName,
              approvedAt: 'Just now',
            };
          }
          return item;
        })
      );
      if (count > 0) {
        appendAudit({
          type: 'Classification',
          who: actorName,
          role: 'Security Administrator',
          target: `${count} columns`,
          summary: `Bulk approved ${count} pending PII classifications`,
          maskingApplied: 'Approved',
          status: 'Allowed',
          sql: '— Bulk classification approval —',
        });
      }
      return count;
    },
    [appendAudit]
  );

  const updateClassification = useCallback((id, patch) => {
    setClassifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  }, []);

  const rejectClassification = useCallback((id, reason, actorName = 'Priya Nair') => {
    setClassifications((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              status: 'Rejected',
              selected: false,
              rejectedBy: actorName,
              rejectedReason: reason,
            }
          : item
      )
    );
  }, []);

  const revokeClassification = useCallback((id) => {
    setClassifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: 'Pending', selected: false } : item))
    );
  }, []);

  // Policy matrix mutation
  const updatePolicyCell = useCallback(
    (dataType, roleId, mode, actorName = 'Priya Nair') => {
      setPolicyMatrix((prev) =>
        prev.map((row) =>
          row.dataType === dataType ? { ...row, rules: { ...row.rules, [roleId]: mode } } : row
        )
      );
      appendAudit({
        type: 'Policy',
        who: actorName,
        role: 'Security Administrator',
        target: `${roleId} · ${dataType}`,
        summary: `Set ${dataType} masking for ${roleId} to ${mode}`,
        maskingApplied: 'Policy update',
        status: 'Updated',
        sql: '— Policy matrix edit —',
      });
    },
    [appendAudit]
  );

  const addCustomPolicy = useCallback(
    (pol, actorName = 'Priya Nair') => {
      const created = {
        id: `pol-${Date.now()}`,
        updatedAt: 'Just now',
        updatedBy: actorName,
        columnsCovered: [
          {
            db: 'Core Banking',
            table: 'public.customers',
            column: pol.dataType.toLowerCase().replace(/\s+/g, '_'),
          },
        ],
        history: [
          { when: 'Just now', who: actorName, change: `Created policy ${pol.name} (${pol.mode})` },
        ],
        ...pol,
      };
      setCustomPolicies((prev) => [created, ...prev]);
      if (pol.roleId && pol.dataType && pol.mode) {
        updatePolicyCell(pol.dataType, pol.roleId, pol.mode, actorName);
      }
      return created;
    },
    [updatePolicyCell]
  );

  const deleteCustomPolicy = useCallback((id) => {
    setCustomPolicies((prev) => prev.filter((p) => p.id !== id));
  }, []);

  // Users
  const addUser = useCallback((u) => {
    const initials = u.name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0].toUpperCase())
      .join('');
    const created = {
      id: `usr-${Date.now()}`,
      initials: initials || 'U',
      username: u.email.split('@')[0],
      twoFactor: true,
      lastSignIn: 'Never (Invited)',
      queriesToday: 0,
      recentActivity: [{ time: 'Just now', action: 'User account provisioned', status: 'Allowed' }],
      ...u,
    };
    setUsers((prev) => [created, ...prev]);
    return created;
  }, []);

  const updateUser = useCallback((id, patch) => {
    setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  }, []);

  // Access requests
  const createAccessRequest = useCallback((req) => {
    const created = {
      id: `REQ-${302 + nextRandomInt(600)}`,
      asked: 'Just now',
      status: 'Pending',
      ...req,
    };
    setAccessRequests((prev) => [created, ...prev]);
    return created;
  }, []);

  const decideAccessRequest = useCallback(
    (id, decision, actorName = 'Priya Nair') => {
      setAccessRequests((prev) =>
        prev.map((r) => (r.id === id ? { ...r, status: decision, decidedBy: actorName } : r))
      );
      appendAudit({
        type: 'Access',
        who: actorName,
        role: 'Security Administrator',
        target: id,
        summary: `${decision} temporary access request ${id}`,
        maskingApplied: decision === 'Approved' ? 'Time-limited grant' : 'Denied',
        status: decision === 'Approved' ? 'Allowed' : 'Rejected',
        sql: '— Access request decision —',
      });
    },
    [appendAudit]
  );

  // Notifications
  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  }, []);

  const markNotificationRead = useCallback((id) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, unread: false } : n)));
  }, []);

  const pendingClassificationCount = classifications.filter((c) => c.status === 'Pending').length;
  const unreadNotificationCount = notifications.filter((n) => n.unread).length;

  return (
    <AppStateContext.Provider
      value={{
        connections,
        removedConnections,
        addConnection,
        updateConnection,
        removeConnection,
        restoreConnection,
        classifications,
        pendingClassificationCount,
        toggleClassificationSelect,
        approveClassification,
        approveSelectedClassifications,
        updateClassification,
        rejectClassification,
        revokeClassification,
        policyMatrix,
        customPolicies,
        updatePolicyCell,
        addCustomPolicy,
        deleteCustomPolicy,
        users,
        addUser,
        updateUser,
        notifications,
        unreadNotificationCount,
        markAllNotificationsRead,
        markNotificationRead,
        queryHistory,
        setQueryHistory,
        savedQueries,
        setSavedQueries,
        auditEvents,
        appendAudit,
        accessRequests,
        createAccessRequest,
        decideAccessRequest,
        complaints,
        setComplaints,
        reports,
        setReports,
        settings,
        setSettings,
      }}
    >
      {children}
    </AppStateContext.Provider>
  );
}

export function useAppState() {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used within AppStateProvider');
  return ctx;
}
