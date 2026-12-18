import { describe, expect, it } from 'vitest';
import {
  canAccessRoute,
  isSqlWorkspaceEligible,
  resolvePersonaFromAuthUser,
  ROLE_LIST,
  ROLES,
} from './rbac';

describe('MaskLens RBAC Personas & Route Guards', () => {
  it('defines all 7 personas cleanly', () => {
    expect(ROLE_LIST).toHaveLength(7);
    expect(ROLE_LIST.map((r) => r.id)).toEqual([
      ROLES.TELLER,
      ROLES.CSO,
      ROLES.BRANCH_MANAGER,
      ROLES.DATA_ANALYST,
      ROLES.AUDITOR,
      ROLES.DBA,
      ROLES.SECURITY_ADMIN,
    ]);
  });

  it('maps backend roles to personas without elevating privileges', () => {
    expect(resolvePersonaFromAuthUser({ roles: ['SUPPORT'], permissions: ['POLICY_VIEW', 'QUERY_EXECUTE'] })).toBe(
      ROLES.TELLER
    );
    expect(resolvePersonaFromAuthUser({ roles: ['ANALYST'], permissions: ['POLICY_VIEW', 'QUERY_EXECUTE'] })).toBe(
      ROLES.DATA_ANALYST
    );
    expect(resolvePersonaFromAuthUser({ roles: ['AUDITOR'], permissions: ['AUDIT_VIEW', 'AUDIT_VERIFY'] })).toBe(
      ROLES.AUDITOR
    );
    expect(resolvePersonaFromAuthUser({ roles: ['ADMIN'], isAdmin: true })).toBe(ROLES.SECURITY_ADMIN);
  });

  it('enforces strict workspace separation for Analyst SQL Editor vs Support Customer Lookup', () => {
    const analyst = { roles: ['ANALYST'], permissions: ['POLICY_VIEW', 'QUERY_EXECUTE'] };
    const support = { roles: ['SUPPORT'], permissions: ['POLICY_VIEW', 'QUERY_EXECUTE'] };
    const auditor = { roles: ['AUDITOR'], permissions: ['POLICY_VIEW', 'AUDIT_VIEW', 'AUDIT_VERIFY'] };

    expect(isSqlWorkspaceEligible(analyst, ROLES.DATA_ANALYST)).toBe(true);
    expect(isSqlWorkspaceEligible(support, ROLES.TELLER)).toBe(false);
    expect(isSqlWorkspaceEligible(auditor, ROLES.AUDITOR)).toBe(false);

    expect(canAccessRoute(ROLES.DATA_ANALYST, '/query', analyst)).toBe(true);
    expect(canAccessRoute(ROLES.TELLER, '/query', support)).toBe(false);
    expect(canAccessRoute(ROLES.TELLER, '/customer-lookup', support)).toBe(true);
    expect(canAccessRoute(ROLES.TELLER, '/users', support)).toBe(false);
    expect(canAccessRoute(ROLES.AUDITOR, '/audit', auditor)).toBe(true);
    expect(canAccessRoute(ROLES.AUDITOR, '/policies', auditor)).toBe(true);
  });
});
