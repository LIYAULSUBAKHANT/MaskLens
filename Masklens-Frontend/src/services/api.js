import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

// Keep authentication tokens strictly in module memory (never in localStorage or logs)
const tokenStore = {
  accessToken: null,
  refreshToken: null,
  expiresAtMs: null,
};

let onSessionExpiredHandler = null;
let onUserUpdatedHandler = null;
let inflightRefreshPromise = null;

export function setAuthTokens({ accessToken, refreshToken, expiresInSeconds }) {
  tokenStore.accessToken = accessToken || null;
  tokenStore.refreshToken = refreshToken || null;
  tokenStore.expiresAtMs =
    typeof expiresInSeconds === 'number' ? Date.now() + expiresInSeconds * 1000 : null;
}

export function clearAuthTokens() {
  tokenStore.accessToken = null;
  tokenStore.refreshToken = null;
  tokenStore.expiresAtMs = null;
}

export function getInMemoryRefreshToken() {
  return tokenStore.refreshToken;
}

export function hasInMemoryAccessToken() {
  return Boolean(tokenStore.accessToken);
}

export function registerAuthCallbacks({ onSessionExpired, onUserUpdated }) {
  onSessionExpiredHandler = typeof onSessionExpired === 'function' ? onSessionExpired : null;
  onUserUpdatedHandler = typeof onUserUpdated === 'function' ? onUserUpdated : null;
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

const refreshClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

export async function refreshSessionSingleFlight() {
  if (!tokenStore.refreshToken) {
    throw new Error('No active refresh token available.');
  }
  if (inflightRefreshPromise) {
    return inflightRefreshPromise;
  }

  const activeRefreshToken = tokenStore.refreshToken;
  inflightRefreshPromise = refreshClient
    .post('/auth/refresh', { refreshToken: activeRefreshToken })
    .then((res) => {
      const data = res?.data?.data;
      if (!data?.accessToken || !data?.refreshToken) {
        throw new Error('Invalid token refresh response.');
      }
      setAuthTokens({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresInSeconds: data.expiresInSeconds,
      });
      if (data.user && onUserUpdatedHandler) {
        onUserUpdatedHandler(data.user);
      }
      return data;
    })
    .catch((err) => {
      clearAuthTokens();
      if (onSessionExpiredHandler) {
        onSessionExpiredHandler();
      }
      throw err;
    })
    .finally(() => {
      inflightRefreshPromise = null;
    });

  return inflightRefreshPromise;
}

apiClient.interceptors.request.use((config) => {
  if (tokenStore.accessToken) {
    config.headers.Authorization = `Bearer ${tokenStore.accessToken}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error?.config;
    const status = error?.response?.status;
    const url = String(originalRequest?.url || '');

    const isAuthExchange =
      url.includes('/auth/login') || url.includes('/auth/refresh') || url.includes('/auth/logout');

    if (status === 401 && originalRequest && !originalRequest._retry && !isAuthExchange) {
      if (!tokenStore.refreshToken) {
        clearAuthTokens();
        if (onSessionExpiredHandler) {
          onSessionExpiredHandler();
        }
        return Promise.reject(error);
      }

      originalRequest._retry = true;
      try {
        const refreshed = await refreshSessionSingleFlight();
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${refreshed.accessToken}`;
        return apiClient(originalRequest);
      } catch (refreshErr) {
        return Promise.reject(refreshErr);
      }
    }

    return Promise.reject(error);
  }
);

export function extractApiError(err, fallback = 'Request failed') {
  const resData = err?.response?.data;
  if (resData && typeof resData === 'object') {
    const rejection = resData.rejection;
    return {
      status: err.response.status,
      code: rejection?.errorCode || resData.code || 'API_ERROR',
      message: rejection?.reason || resData.message || fallback,
      clause: rejection?.clause || null,
      decisionReasonCode: rejection?.decisionReasonCode || null,
      raw: resData,
    };
  }
  return {
    status: err?.response?.status || 0,
    code: 'NETWORK_ERROR',
    message: err?.message || fallback,
    clause: null,
    decisionReasonCode: null,
    raw: null,
  };
}

export const authApi = {
  login: async (identifier, password) => {
    const res = await apiClient.post('/auth/login', { identifier, password });
    return res.data?.data;
  },
  refresh: () => refreshSessionSingleFlight(),
  logout: async () => {
    const rt = tokenStore.refreshToken;
    clearAuthTokens();
    if (!rt) return { success: true };
    try {
      const res = await refreshClient.post('/auth/logout', { refreshToken: rt });
      return res.data;
    } catch {
      return { success: false };
    }
  },
  me: async () => {
    const res = await apiClient.get('/auth/me');
    return res.data?.data;
  },
  createUser: async (payload) => {
    const res = await apiClient.post('/auth/users', payload);
    return res.data?.data;
  },
};

export const rbacApi = {
  listRoles: async () => {
    const res = await apiClient.get('/rbac/roles');
    return res.data?.data || [];
  },
  getRole: async (roleId) => {
    const res = await apiClient.get(`/rbac/roles/${roleId}`);
    return res.data?.data;
  },
  createRole: async (payload) => {
    const res = await apiClient.post('/rbac/roles', payload);
    return res.data?.data;
  },
  updateRole: async (roleId, payload) => {
    const res = await apiClient.patch(`/rbac/roles/${roleId}`, payload);
    return res.data?.data;
  },
  replaceRolePermissions: async (roleId, permissionCodes) => {
    const res = await apiClient.put(`/rbac/roles/${roleId}/permissions`, { permissionCodes });
    return res.data?.data;
  },
  addRolePermissions: async (roleId, permissionCodes) => {
    const res = await apiClient.post(`/rbac/roles/${roleId}/permissions`, { permissionCodes });
    return res.data?.data;
  },
  listPermissions: async () => {
    const res = await apiClient.get('/rbac/permissions');
    return res.data?.data || [];
  },
  getUserRoles: async (userId) => {
    const res = await apiClient.get(`/rbac/users/${userId}/roles`);
    return res.data?.data;
  },
  assignUserRole: async (userId, payload) => {
    const res = await apiClient.post(`/rbac/users/${userId}/roles`, payload);
    return res.data?.data;
  },
  removeUserRole: async (userId, roleId) => {
    const res = await apiClient.delete(`/rbac/users/${userId}/roles/${roleId}`);
    return res.data?.data;
  },
  listAuditEvents: async (limit = 50) => {
    const res = await apiClient.get('/rbac/audit-events', { params: { limit } });
    return res.data?.data || [];
  },
};

export const databaseApi = {
  getHealth: async () => {
    const res = await apiClient.get('/database/health');
    return res.data;
  },
  listAdapters: async () => {
    const res = await apiClient.get('/database/adapters');
    return res.data?.data || [];
  },
  getAllAdaptersHealth: async () => {
    const res = await apiClient.get('/database/adapters/health');
    return res.data?.data || [];
  },
  getAdapterHealth: async (connectionId) => {
    const res = await apiClient.get(`/database/adapters/${encodeURIComponent(connectionId)}/health`);
    return res.data?.data;
  },
  getAdapterCapabilities: async (connectionId) => {
    const res = await apiClient.get(
      `/database/adapters/${encodeURIComponent(connectionId)}/capabilities`
    );
    return res.data?.data;
  },
};

export const schemaApi = {
  triggerScan: async (connectionId) => {
    const res = await apiClient.post('/schema/scan', connectionId ? { connectionId } : {});
    return res.data?.scan;
  },
  getLatest: async (connectionId) => {
    const res = await apiClient.get('/schema/latest', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data?.scan;
  },
  listTables: async (connectionId) => {
    const res = await apiClient.get('/schema/tables', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data;
  },
  listTableColumns: async (tableName, connectionId) => {
    const res = await apiClient.get(`/schema/tables/${encodeURIComponent(tableName)}/columns`, {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data;
  },
  listRelationships: async (connectionId) => {
    const res = await apiClient.get('/schema/relationships', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data;
  },
  listIndexes: async (connectionId) => {
    const res = await apiClient.get('/schema/indexes', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data;
  },
};

export function formatEngineLabel(type, connectionId = '') {
  const t = String(type || '').toLowerCase();
  if (t === 'postgres' || t === 'postgresql') return 'PostgreSQL';
  if (t === 'mysql') return 'MySQL';
  if (t === 'sqlite') return 'SQLite';
  const idLower = String(connectionId || '').toLowerCase();
  if (idLower.includes('postgres') || idLower.includes('pg')) return 'PostgreSQL';
  if (idLower.includes('mysql')) return 'MySQL';
  return 'SQLite';
}

export async function loadDatasourceOptions({ canManageConnections = false } = {}) {
  const byId = new Map();
  byId.set('saffron_bank', { connectionId: 'saffron_bank', type: 'sqlite' });

  if (canManageConnections) {
    try {
      const adapters = await databaseApi.listAdapters();
      for (const a of adapters || []) {
        if (a?.connectionId) {
          byId.set(a.connectionId, { connectionId: a.connectionId, type: a.type });
        }
      }
    } catch {
      // Fallback cleanly if user lacks DATASOURCE_MANAGE
    }
  }

  try {
    const cls = await classificationApi.listResults();
    for (const c of cls || []) {
      if (c?.connectionId && !byId.has(c.connectionId)) {
        byId.set(c.connectionId, {
          connectionId: c.connectionId,
          type: formatEngineLabel('', c.connectionId).toLowerCase(),
        });
      }
    }
  } catch {
    // Ignore if user lacks POLICY_VIEW
  }

  return Array.from(byId.values());
}

export const piiApi = {
  triggerScan: async (payload = {}) => {
    const res = await apiClient.post('/pii-detection/scan', payload);
    return res.data?.data;
  },
  getLatest: async (connectionId) => {
    const res = await apiClient.get('/pii-detection/latest', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data?.data;
  },
  listRuns: async (connectionId) => {
    const res = await apiClient.get('/pii-detection/runs', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data?.data || [];
  },
  getRun: async (runId) => {
    const res = await apiClient.get(`/pii-detection/runs/${runId}`);
    return res.data?.data;
  },
  listResults: async (params = {}) => {
    const res = await apiClient.get('/pii-detection/results', { params });
    return res.data;
  },
  getSummary: async (connectionId) => {
    const res = await apiClient.get('/pii-detection/summary', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data?.data;
  },
};

export const classificationApi = {
  runClassification: async (payload = {}) => {
    const res = await apiClient.post('/classification/run', payload);
    return res.data?.data;
  },
  getLatest: async (connectionId) => {
    const res = await apiClient.get('/classification/latest', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data?.data;
  },
  listResults: async (params = {}) => {
    const res = await apiClient.get('/classification/results', { params });
    return res.data?.data || [];
  },
  listQuarantined: async (connectionId) => {
    const res = await apiClient.get('/classification/quarantined', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data?.data || [];
  },
  listPendingReview: async (connectionId) => {
    const res = await apiClient.get('/classification/pending-review', {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data?.data || [];
  },
  getDetail: async (id) => {
    const res = await apiClient.get(`/classification/${id}`);
    return res.data?.data;
  },
  review: async (id, payload) => {
    const res = await apiClient.post(`/classification/${id}/review`, payload);
    return res.data?.data;
  },
  getHistory: async (id) => {
    const res = await apiClient.get(`/classification/${id}/history`);
    return res.data?.data || [];
  },
};

export const policyApi = {
  listPolicies: async (params = {}) => {
    const res = await apiClient.get('/policies', { params });
    return res.data?.data || [];
  },
  getPolicy: async (id) => {
    const res = await apiClient.get(`/policies/${id}`);
    return res.data?.data;
  },
  getPolicyVersions: async (id) => {
    const res = await apiClient.get(`/policies/${id}/versions`);
    return res.data?.data || [];
  },
  createPolicy: async (payload) => {
    const res = await apiClient.post('/policies', payload);
    return res.data?.data;
  },
  updatePolicy: async (id, payload) => {
    const res = await apiClient.patch(`/policies/${id}`, payload);
    return res.data?.data;
  },
  activatePolicy: async (id, changeReason) => {
    const res = await apiClient.post(`/policies/${id}/activate`, { changeReason });
    return res.data?.data;
  },
  deactivatePolicy: async (id, changeReason) => {
    const res = await apiClient.post(`/policies/${id}/deactivate`, { changeReason });
    return res.data?.data;
  },
  listStrategies: async () => {
    const res = await apiClient.get('/policies/strategies');
    return res.data?.data || [];
  },
  getStrategy: async (id) => {
    const res = await apiClient.get(`/policies/strategies/${id}`);
    return res.data?.data;
  },
  createStrategy: async (payload) => {
    const res = await apiClient.post('/policies/strategies', payload);
    return res.data?.data;
  },
  updateStrategy: async (id, payload) => {
    const res = await apiClient.patch(`/policies/strategies/${id}`, payload);
    return res.data?.data;
  },
  evaluate: async (payload) => {
    const res = await apiClient.post('/policies/evaluate', payload);
    return res.data;
  },
  listAuditEvents: async (limit = 50) => {
    const res = await apiClient.get('/policies/audit-events', { params: { limit } });
    return res.data?.data || [];
  },
};

export const queryApi = {
  validate: async (payload) => {
    const res = await apiClient.post('/query/validate', payload);
    return res.data;
  },
  execute: async (payload) => {
    const res = await apiClient.post('/query/execute', payload);
    return res.data;
  },
};

export const auditApi = {
  listEvents: async (params = {}) => {
    const res = await apiClient.get('/audit/events', { params });
    return res.data;
  },
  getEvent: async (id) => {
    const res = await apiClient.get(`/audit/events/${id}`);
    return res.data?.data;
  },
  verifyChain: async () => {
    const res = await apiClient.get('/audit/verify');
    return res.data?.data;
  },
};

export const accessRequestApi = {
  create: async (payload) => {
    const res = await apiClient.post('/access-requests', payload);
    return res.data?.data;
  },
  list: async (params = {}) => {
    const res = await apiClient.get('/access-requests', { params });
    return res.data?.data || [];
  },
  getById: async (id) => {
    const res = await apiClient.get(`/access-requests/${id}`);
    return res.data?.data;
  },
  approve: async (id, payload) => {
    const res = await apiClient.post(`/access-requests/${id}/approve`, payload);
    return res.data?.data;
  },
  reject: async (id, reason) => {
    const res = await apiClient.post(`/access-requests/${id}/reject`, { reason });
    return res.data?.data;
  },
  revoke: async (id, reason) => {
    const res = await apiClient.post(`/access-requests/${id}/revoke`, { reason });
    return res.data?.data;
  },
};

export const sentinelApi = {
  getHealth: async () => {
    const res = await apiClient.get('/sentinel/health');
    return res.data?.data;
  },
  analyze: async (payload) => {
    const res = await apiClient.post('/sentinel/analyze', payload, { timeout: 150000 });
    return res.data?.data;
  },
  generateRedTeam: async (payload) => {
    const res = await apiClient.post('/sentinel/redteam/generate', payload, { timeout: 150000 });
    return res.data?.data;
  },
  executeRedTeam: async (payload) => {
    const res = await apiClient.post('/sentinel/redteam/execute', payload, { timeout: 60000 });
    return res.data?.data;
  },
  createDefenseDraft: async (payload) => {
    const res = await apiClient.post('/sentinel/defense/draft', payload, { timeout: 150000 });
    return res.data?.data;
  },
  generateValidationPlan: async (payload) => {
    const res = await apiClient.post('/sentinel/validation-plan', payload, { timeout: 150000 });
    return res.data?.data;
  },
  listDrafts: async () => {
    const res = await apiClient.get('/sentinel/drafts');
    return res.data?.data || [];
  },
  approveDraft: async (id, approvalReason) => {
    const res = await apiClient.post(`/sentinel/drafts/${id}/approve`, { approvalReason });
    return res.data?.data;
  },
  rejectDraft: async (id, rejectionReason) => {
    const res = await apiClient.post(`/sentinel/drafts/${id}/reject`, { rejectionReason });
    return res.data?.data;
  },
};

export const nerApi = {
  getHealth: async () => {
    const res = await apiClient.get('/ner/health');
    return res.data?.data;
  },
  redact: async (text) => {
    const res = await apiClient.post('/ner/redact', { text }, { timeout: 30000 });
    return res.data;
  },
};
