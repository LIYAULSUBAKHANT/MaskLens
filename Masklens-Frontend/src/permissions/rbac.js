// Centralized Permission-Driven RBAC & Persona Mapping for MaskLens
// UI visibility derives strictly from backend-issued roles and permissions.

export const ROLES = {
  TELLER: 'teller',
  CSO: 'cso',
  BRANCH_MANAGER: 'branch_manager',
  DATA_ANALYST: 'data_analyst',
  AUDITOR: 'auditor',
  DBA: 'dba',
  SECURITY_ADMIN: 'security_admin',
};

export const ROLE_META = {
  [ROLES.TELLER]: {
    id: ROLES.TELLER,
    label: 'Customer Support / Teller',
    fullLabel: 'Customer Support / Teller',
    initials: 'SP',
    userName: 'Support Operator',
    email: '',
    branch: 'Branch Operations',
    switchSubtitle: 'Masked customer lookup & support workflows',
    bannerText: 'You can use approved customer lookup workflows. Sensitive IDs and cards stay masked.',
    defaultRoute: '/overview',
  },
  [ROLES.CSO]: {
    id: ROLES.CSO,
    label: 'Customer Service Officer',
    fullLabel: 'Customer Service Officer',
    initials: 'CS',
    userName: 'Customer Service Officer',
    email: '',
    branch: 'Branch Operations',
    switchSubtitle: 'Masked profiles & service workflows',
    bannerText: 'You handle customer profiles and service requests with backend-enforced PII masking.',
    defaultRoute: '/overview',
  },
  [ROLES.BRANCH_MANAGER]: {
    id: ROLES.BRANCH_MANAGER,
    label: 'Branch Manager',
    fullLabel: 'Branch Manager',
    initials: 'BM',
    userName: 'Branch Manager',
    email: '',
    branch: 'Branch Oversight',
    switchSubtitle: 'Branch reports & compliance overview',
    bannerText: 'You oversee branch compliance reports and staff access workflows.',
    defaultRoute: '/overview',
  },
  [ROLES.DATA_ANALYST]: {
    id: ROLES.DATA_ANALYST,
    label: 'Data Analyst',
    fullLabel: 'Data Analyst',
    initials: 'AN',
    userName: 'Data Analyst',
    email: '',
    branch: 'Analytics Gateway',
    switchSubtitle: 'Approved datasets & SQL query gateway',
    bannerText: 'You can validate and run read-only SELECT queries through the MaskLens gateway. Unauthorized PII is masked or denied.',
    defaultRoute: '/overview',
  },
  [ROLES.AUDITOR]: {
    id: ROLES.AUDITOR,
    label: 'Auditor',
    fullLabel: 'Auditor / Compliance Officer',
    initials: 'AU',
    userName: 'Compliance Auditor',
    email: '',
    branch: 'Compliance & Audit',
    switchSubtitle: 'Read-only audit logs & chain verification',
    bannerText: 'You have read-only access to tamper-evident audit trails and SHA-256 chain verification.',
    defaultRoute: '/overview',
  },
  [ROLES.DBA]: {
    id: ROLES.DBA,
    label: 'Developer / DBA',
    fullLabel: 'Developer / Database Administrator',
    initials: 'DB',
    userName: 'Database Administrator',
    email: '',
    branch: 'Infrastructure Ops',
    switchSubtitle: 'Connections, schema scans & PII discovery',
    bannerText: 'You manage schema discovery, adapter health, and PII scans without storing raw sample values.',
    defaultRoute: '/overview',
  },
  [ROLES.SECURITY_ADMIN]: {
    id: ROLES.SECURITY_ADMIN,
    label: 'Security Administrator',
    fullLabel: 'Security Administrator',
    initials: 'SA',
    userName: 'Security Administrator',
    email: '',
    branch: 'Enterprise Security',
    switchSubtitle: 'Governance, classification, policies & RBAC',
    bannerText: 'You administer PII classifications, masking policies, access approvals, and platform governance.',
    defaultRoute: '/overview',
  },
};

export const ROLE_LIST = [
  ROLE_META[ROLES.TELLER],
  ROLE_META[ROLES.CSO],
  ROLE_META[ROLES.BRANCH_MANAGER],
  ROLE_META[ROLES.DATA_ANALYST],
  ROLE_META[ROLES.AUDITOR],
  ROLE_META[ROLES.DBA],
  ROLE_META[ROLES.SECURITY_ADMIN],
];

export function hasPermission(userOrPerms, permissionCode) {
  const perms = Array.isArray(userOrPerms)
    ? userOrPerms
    : Array.isArray(userOrPerms?.permissions)
      ? userOrPerms.permissions
      : [];
  return perms.includes(permissionCode);
}

export function hasAnyPermission(userOrPerms, permissionCodes) {
  return permissionCodes.some((code) => hasPermission(userOrPerms, code));
}

export function hasBackendRole(user, roleName) {
  const roles = Array.isArray(user?.backendRoles)
    ? user.backendRoles
    : Array.isArray(user?.roles)
      ? user.roles
      : [];
  return roles.some((r) => String(r).toUpperCase() === String(roleName).toUpperCase());
}

/**
 * Maps authenticated backend user roles & permissions to a UI persona without elevating privileges.
 */
export function resolvePersonaFromAuthUser(authUser) {
  if (!authUser) return ROLES.TELLER;
  const roles = (authUser.roles || []).map((r) => String(r).toUpperCase());

  if (authUser.isAdmin || roles.includes('ADMIN') || roles.includes('SECURITY_OFFICER')) {
    return ROLES.SECURITY_ADMIN;
  }
  if (roles.includes('ANALYST')) {
    return ROLES.DATA_ANALYST;
  }
  if (roles.includes('AUDITOR')) {
    return ROLES.AUDITOR;
  }
  if (roles.includes('DEVELOPER')) {
    return ROLES.DBA;
  }
  if (roles.includes('SUPPORT')) {
    const uname = String(authUser.username || '').toLowerCase();
    if (uname.includes('cso')) return ROLES.CSO;
    if (uname.includes('branch') || uname.includes('manager')) return ROLES.BRANCH_MANAGER;
    return ROLES.TELLER;
  }

  // Fallback for custom RBAC roles based on backend-granted permissions
  if (hasAnyPermission(authUser, ['CLASSIFICATION_REVIEW', 'POLICY_MANAGE', 'USER_MANAGE', 'ROLE_MANAGE'])) {
    return ROLES.SECURITY_ADMIN;
  }
  if (hasPermission(authUser, 'AUDIT_VERIFY') || hasPermission(authUser, 'AUDIT_VIEW')) {
    return ROLES.AUDITOR;
  }
  if (hasAnyPermission(authUser, ['DATASOURCE_MANAGE', 'SCHEMA_SCAN'])) {
    return ROLES.DBA;
  }
  if (hasPermission(authUser, 'QUERY_EXECUTE')) {
    return ROLES.DATA_ANALYST;
  }
  return ROLES.TELLER;
}

/**
 * Strict rule from Stage 15 specification:
 * - ANALYST is the dedicated SQL Query Editor persona.
 * - ADMIN and SUPPORT must NOT automatically receive SQL Query Editor exposure.
 */
export function isSqlWorkspaceEligible(authUser, roleId) {
  if (!authUser || !hasPermission(authUser, 'QUERY_EXECUTE')) {
    return false;
  }
  if (hasBackendRole(authUser, 'ANALYST')) {
    return true;
  }
  if (
    hasBackendRole(authUser, 'SUPPORT') ||
    hasBackendRole(authUser, 'ADMIN') ||
    authUser.isAdmin ||
    hasBackendRole(authUser, 'SECURITY_OFFICER')
  ) {
    return false;
  }
  return roleId === ROLES.DATA_ANALYST;
}

export function getRoleNavigation(roleId, pendingCount = 0, authUser = null) {
  if (authUser && Array.isArray(authUser.permissions)) {
    const items = [{ type: 'link', path: '/overview', label: 'Overview', icon: 'home' }];
    const sqlEligible = isSqlWorkspaceEligible(authUser, roleId);
    const isSupport =
      hasBackendRole(authUser, 'SUPPORT') ||
      roleId === ROLES.TELLER ||
      roleId === ROLES.CSO ||
      roleId === ROLES.BRANCH_MANAGER;

    if (sqlEligible) {
      items.push({ type: 'group', label: 'Analytics Gateway' });
      items.push({ type: 'link', path: '/query', label: 'Query Workspace', icon: 'terminal' });
      if (hasPermission(authUser, 'POLICY_VIEW')) {
        items.push({ type: 'link', path: '/datasets', label: 'Approved Datasets', icon: 'layers' });
        items.push({ type: 'link', path: '/explain', label: 'Explain My Mask', icon: 'infoCircle' });
      }
      items.push({ type: 'link', path: '/access-requests', label: 'Access Requests', icon: 'key' });
    }

    if (isSupport && !sqlEligible) {
      items.push({ type: 'group', label: 'Customer Operations' });
      items.push({ type: 'link', path: '/customer-lookup', label: 'Customer Lookup', icon: 'search' });
      items.push({ type: 'link', path: '/customer-profiles', label: 'Customer Profiles', icon: 'users' });
      items.push({ type: 'link', path: '/complaints', label: 'Complaints', icon: 'messageSquare' });
      if (roleId === ROLES.BRANCH_MANAGER) {
        items.push({ type: 'link', path: '/branch-reports', label: 'Branch Reports', icon: 'barChart' });
        items.push({ type: 'link', path: '/staff-activity', label: 'Staff Activity', icon: 'activity' });
      }
      if (hasPermission(authUser, 'POLICY_VIEW')) {
        items.push({ type: 'link', path: '/explain', label: 'Explain My Mask', icon: 'infoCircle' });
      }
      items.push({ type: 'link', path: '/access-requests', label: 'Access Requests', icon: 'key' });
    }

    const protectItems = [];
    if (hasAnyPermission(authUser, ['POLICY_VIEW', 'CLASSIFICATION_REVIEW'])) {
      protectItems.push({
        type: 'link',
        path: '/classification',
        label: 'Classification Review',
        icon: 'checkSquare',
        badge: pendingCount > 0 ? pendingCount : null,
      });
    }
    if (hasAnyPermission(authUser, ['POLICY_VIEW', 'POLICY_MANAGE']) && !sqlEligible && !isSupport && roleId !== ROLES.AUDITOR) {
      protectItems.push({ type: 'link', path: '/policies', label: 'Masking Policies', icon: 'shield' });
    }
    if (protectItems.length > 0 && (roleId === ROLES.SECURITY_ADMIN || hasAnyPermission(authUser, ['CLASSIFICATION_REVIEW', 'POLICY_MANAGE']))) {
      items.push({ type: 'group', label: 'Protect' });
      items.push(...protectItems);
    }

    const infraItems = [];
    if (hasPermission(authUser, 'DATASOURCE_MANAGE')) {
      infraItems.push({ type: 'link', path: '/connections', label: 'Database Connections', icon: 'database' });
      infraItems.push({ type: 'link', path: '/database-health', label: 'Database Health', icon: 'activity' });
    }
    if (hasPermission(authUser, 'SCHEMA_SCAN')) {
      infraItems.push({ type: 'link', path: '/discovery', label: 'Data Discovery', icon: 'compass' });
    }
    if (infraItems.length > 0) {
      items.push({ type: 'group', label: 'Databases' });
      items.push(...infraItems);
    }

    const governItems = [];
    if (hasPermission(authUser, 'AUDIT_VIEW')) {
      governItems.push({ type: 'link', path: '/audit', label: 'Audit & Verification', icon: 'fileText' });
      governItems.push({ type: 'link', path: '/security-monitoring', label: 'Security Monitoring', icon: 'alertTriangle' });
      if (roleId === ROLES.AUDITOR) {
        governItems.push({ type: 'link', path: '/access-history', label: 'Access History', icon: 'activity' });
        governItems.push({ type: 'link', path: '/compliance-reports', label: 'Compliance Reports', icon: 'barChart' });
      }
    }
    if (!sqlEligible && !isSupport) {
      governItems.push({ type: 'link', path: '/access-requests', label: 'Access Requests', icon: 'key' });
    }
    if (hasAnyPermission(authUser, ['USER_MANAGE', 'ROLE_MANAGE'])) {
      governItems.push({ type: 'link', path: '/users', label: 'User & RBAC Admin', icon: 'users' });
    }
    if (hasPermission(authUser, 'POLICY_VIEW') && !sqlEligible && !isSupport) {
      governItems.push({ type: 'link', path: '/explain', label: 'Explain My Mask', icon: 'infoCircle' });
    }
    if (governItems.length > 0) {
      items.push({ type: 'group', label: 'Govern' });
      items.push(...governItems);
    }

    const piItems = [];
    if (hasPermission(authUser, 'POLICY_VIEW')) {
      piItems.push({ type: 'link', path: '/privacy-intelligence', label: 'Privacy Intelligence', icon: 'shield' });
      piItems.push({ type: 'link', path: '/privacy-intelligence/investigations', label: 'Investigations', icon: 'search' });
      piItems.push({ type: 'link', path: '/privacy-intelligence/recommendations', label: 'Recommendations', icon: 'checkSquare' });
    }
    if (hasAnyPermission(authUser, ['QUERY_EXECUTE', 'POLICY_VIEW'])) {
      piItems.push({ type: 'link', path: '/privacy-intelligence/redaction', label: 'Text Redaction', icon: 'fileText' });
    }
    if (piItems.length > 0) {
      items.push({ type: 'group', label: 'Privacy Intelligence' });
      items.push(...piItems);
    }

    items.push({ type: 'group', label: 'Account' });
    items.push({ type: 'link', path: '/settings', label: 'Settings', icon: 'sliders' });
    return items;
  }

  // Fallback legacy layout when not yet authenticated
  return [{ type: 'link', path: '/overview', label: 'Overview', icon: 'home' }];
}

export const ROUTE_PERMISSIONS = {
  '/overview': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER, ROLES.DATA_ANALYST, ROLES.AUDITOR, ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/notifications': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER, ROLES.DATA_ANALYST, ROLES.AUDITOR, ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/help': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER, ROLES.DATA_ANALYST, ROLES.AUDITOR, ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/settings': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER, ROLES.DATA_ANALYST, ROLES.AUDITOR, ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/access-requests': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER, ROLES.DATA_ANALYST, ROLES.AUDITOR, ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/navigation-matrix': [ROLES.SECURITY_ADMIN, ROLES.AUDITOR],
  '/customer-lookup': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER],
  '/customer-profiles': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER],
  '/complaints': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER],
  '/branch-reports': [ROLES.BRANCH_MANAGER, ROLES.SECURITY_ADMIN],
  '/staff-activity': [ROLES.BRANCH_MANAGER, ROLES.SECURITY_ADMIN],
  '/out-of-branch-blocked': [ROLES.BRANCH_MANAGER, ROLES.TELLER, ROLES.CSO],
  '/datasets': [ROLES.DATA_ANALYST, ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/query': [ROLES.DATA_ANALYST],
  '/explain': [ROLES.TELLER, ROLES.CSO, ROLES.BRANCH_MANAGER, ROLES.DATA_ANALYST, ROLES.DBA, ROLES.SECURITY_ADMIN, ROLES.AUDITOR],
  '/audit': [ROLES.AUDITOR, ROLES.SECURITY_ADMIN],
  '/access-history': [ROLES.AUDITOR, ROLES.SECURITY_ADMIN],
  '/compliance-reports': [ROLES.AUDITOR, ROLES.SECURITY_ADMIN],
  '/connections': [ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/discovery': [ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/database-health': [ROLES.DBA, ROLES.SECURITY_ADMIN],
  '/classification': [ROLES.SECURITY_ADMIN],
  '/policies': [ROLES.SECURITY_ADMIN, ROLES.AUDITOR],
  '/security-monitoring': [ROLES.SECURITY_ADMIN, ROLES.AUDITOR],
  '/users': [ROLES.SECURITY_ADMIN],
  '/privacy-intelligence': [ROLES.SECURITY_ADMIN, ROLES.AUDITOR, ROLES.DATA_ANALYST, ROLES.DBA],
};

export const ROUTE_REQUIRED_BACKEND_PERMISSIONS = {
  '/query': ['QUERY_EXECUTE'],
  '/datasets': ['POLICY_VIEW'],
  '/explain': ['POLICY_VIEW'],
  '/connections': ['DATASOURCE_MANAGE'],
  '/database-health': ['DATASOURCE_MANAGE'],
  '/discovery': ['SCHEMA_SCAN'],
  '/classification': ['POLICY_VIEW', 'CLASSIFICATION_REVIEW'],
  '/policies': ['POLICY_VIEW', 'POLICY_MANAGE'],
  '/audit': ['AUDIT_VIEW'],
  '/access-history': ['AUDIT_VIEW'],
  '/compliance-reports': ['AUDIT_VIEW'],
  '/security-monitoring': ['AUDIT_VIEW'],
  '/users': ['USER_MANAGE', 'ROLE_MANAGE'],
  '/customer-lookup': ['POLICY_VIEW'],
  '/customer-profiles': ['POLICY_VIEW'],
  '/privacy-intelligence': ['POLICY_VIEW'],
};

export const ACTION_CAPABILITIES = {
  canViewRawPii: () => false,
  canManageConnections: (user) => hasPermission(user, 'DATASOURCE_MANAGE'),
  canRunDiscoveryScan: (user) => hasPermission(user, 'SCHEMA_SCAN'),
  canApproveClassification: (user) => hasPermission(user, 'CLASSIFICATION_REVIEW'),
  canManagePolicies: (user) => hasPermission(user, 'POLICY_MANAGE'),
  canManageUsers: (user) => hasAnyPermission(user, ['USER_MANAGE', 'ROLE_MANAGE']),
  canApproveAccessRequests: (user) => hasPermission(user, 'POLICY_MANAGE'),
  canRequestAccess: (user) => Boolean(user?.isAuthenticated),
  canRunSqlQueries: (user, roleId) => isSqlWorkspaceEligible(user, roleId),
  canVerifyAudit: (user) => hasPermission(user, 'AUDIT_VERIFY') || hasPermission(user, 'AUDIT_VIEW'),
};

export function canAccessRoute(roleId, path, authUser = null) {
  if (!roleId) return false;
  const normalized = '/' + (path.split('/')[1] || '');

  if (authUser && Array.isArray(authUser.permissions)) {
    if (normalized === '/query') {
      return isSqlWorkspaceEligible(authUser, roleId);
    }
    const reqPerms = ROUTE_REQUIRED_BACKEND_PERMISSIONS[normalized];
    if (reqPerms && reqPerms.length > 0) {
      return hasAnyPermission(authUser, reqPerms);
    }
    if (normalized === '/navigation-matrix') {
      return hasAnyPermission(authUser, ['AUDIT_VIEW', 'ROLE_MANAGE', 'POLICY_VIEW']);
    }
    return true;
  }

  const allowed = ROUTE_PERMISSIONS[normalized];
  if (!allowed) return true;
  return allowed.includes(roleId);
}

export function getRouteDisplayName(path) {
  const seg = '/' + (path.split('/')[1] || '');
  const map = {
    '/overview': 'Overview',
    '/notifications': 'Notifications',
    '/help': 'Help Center',
    '/settings': 'Settings',
    '/customer-lookup': 'Customer Lookup',
    '/customer-profiles': 'Customer Profiles',
    '/complaints': 'Complaints',
    '/branch-reports': 'Branch Reports',
    '/staff-activity': 'Staff Activity',
    '/out-of-branch-blocked': 'Branch Reports',
    '/datasets': 'Approved Datasets',
    '/query': 'Query Workspace',
    '/explain': 'Explain My Mask',
    '/audit': 'Audit & Verification',
    '/access-history': 'Access History',
    '/compliance-reports': 'Compliance Reports',
    '/connections': 'Database Connections',
    '/discovery': 'Data Discovery',
    '/database-health': 'Database Health',
    '/classification': 'Classification Review',
    '/policies': 'Masking Policies',
    '/security-monitoring': 'Security Monitoring',
    '/access-requests': 'Access Requests',
    '/users': 'User & RBAC Admin',
    '/navigation-matrix': 'Navigation & Permissions',
    '/privacy-intelligence': 'Privacy Intelligence',
  };
  return map[seg] || 'MaskLens';
}
