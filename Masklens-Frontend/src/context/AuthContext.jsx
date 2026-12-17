import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  authApi,
  clearAuthTokens,
  extractApiError,
  registerAuthCallbacks,
  setAuthTokens,
} from '../services/api';
import { ROLE_META, ROLES, resolvePersonaFromAuthUser } from '../permissions/rbac';

const AuthContext = createContext(null);

function computeInitials(username, fallback) {
  const clean = String(username || '').trim();
  if (!clean) return fallback;
  const parts = clean.split(/[._\-\s@]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function AuthProvider({ children }) {
  const [backendUser, setBackendUser] = useState(null);
  const [environment, setEnvironment] = useState('Production');
  const [orgName] = useState('First National Bank');
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);

  const resetSession = useCallback((expired = false) => {
    clearAuthTokens();
    setBackendUser(null);
    setSessionExpiredNotice(expired);
  }, []);

  useEffect(() => {
    registerAuthCallbacks({
      onSessionExpired: () => resetSession(true),
      onUserUpdated: (updatedUser) => {
        if (updatedUser) {
          setBackendUser(updatedUser);
        }
      },
    });
    return () => registerAuthCallbacks({ onSessionExpired: null, onUserUpdated: null });
  }, [resetSession]);

  const signInWithPassword = useCallback(async ({ identifier, password }) => {
    setSessionExpiredNotice(false);
    try {
      const authResult = await authApi.login(identifier, password);
      setAuthTokens({
        accessToken: authResult.accessToken,
        refreshToken: authResult.refreshToken,
        expiresInSeconds: authResult.expiresInSeconds,
      });

      // Verify identity & live permissions via GET /api/auth/me
      let verifiedUser = authResult.user;
      try {
        const profile = await authApi.me();
        if (profile && profile.id) {
          verifiedUser = profile;
        }
      } catch {
        // Login payload already returned server-signed SafeAuthUser
      }

      setBackendUser(verifiedUser);
      const resolvedPersona = resolvePersonaFromAuthUser(verifiedUser);
      return {
        ok: true,
        user: verifiedUser,
        roleId: resolvedPersona,
      };
    } catch (err) {
      clearAuthTokens();
      setBackendUser(null);
      const parsed = extractApiError(err, 'Invalid username or password.');
      return {
        ok: false,
        status: parsed.status,
        code: parsed.code,
        error: parsed.message,
      };
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      const profile = await authApi.me();
      if (profile && profile.id) {
        setBackendUser(profile);
      }
      return profile;
    } catch {
      return null;
    }
  }, []);

  const signOut = useCallback(async () => {
    await authApi.logout();
    resetSession(false);
  }, [resetSession]);

  const isAuthenticated = Boolean(backendUser && backendUser.id);
  const roleId = useMemo(
    () => (backendUser ? resolvePersonaFromAuthUser(backendUser) : ROLES.TELLER),
    [backendUser]
  );

  const currentUser = useMemo(() => {
    const base = ROLE_META[roleId] || ROLE_META[ROLES.TELLER];
    if (!backendUser) {
      return {
        ...base,
        id: null,
        username: '',
        email: '',
        roles: [],
        backendRoles: [],
        permissions: [],
        isAdmin: false,
        isAuthenticated: false,
      };
    }
    const rolesList = Array.isArray(backendUser.roles) ? backendUser.roles : [];
    const primaryRoleBadge = rolesList.length > 0 ? rolesList.join(', ') : base.label;
    return {
      ...base,
      id: backendUser.id,
      userId: backendUser.id,
      username: backendUser.username,
      userName: backendUser.username,
      email: backendUser.email,
      accountStatus: backendUser.accountStatus,
      isAdmin: Boolean(backendUser.isAdmin),
      roles: rolesList,
      backendRoles: rolesList,
      permissions: Array.isArray(backendUser.permissions) ? backendUser.permissions : [],
      label: primaryRoleBadge,
      initials: computeInitials(backendUser.username, base.initials),
      isAuthenticated: true,
    };
  }, [backendUser, roleId]);

  return (
    <AuthContext.Provider
      value={{
        isAuthenticated,
        sessionExpiredNotice,
        roleId,
        environment,
        orgName,
        backendUser,
        currentUser,
        permissions: currentUser.permissions,
        signInWithPassword,
        refreshProfile,
        setEnvironment,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
