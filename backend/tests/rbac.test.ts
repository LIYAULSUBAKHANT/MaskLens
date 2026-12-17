import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { provisionUser } from '../src/modules/auth/auth.service';
import {
  evaluateUserPermissions,
  evaluateUserRoles,
} from '../src/modules/rbac/rbac-permission.engine';
import {
  findAllPermissions,
  findAllRoles,
} from '../src/modules/rbac/rbac.repository';

const BASE_URL = 'http://localhost:5000';

test('Stage 7 RBAC Seed & Permission Engine Unit Tests: default roles, permissions, multi-role union, deny-by-default', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();

  const roles = findAllRoles();
  const roleNames = new Set(roles.map((r) => r.name));
  for (const expectedRole of [
    'ADMIN',
    'SECURITY_OFFICER',
    'SUPPORT',
    'ANALYST',
    'AUDITOR',
    'DEVELOPER',
  ]) {
    assert.ok(roleNames.has(expectedRole), `Missing default role: ${expectedRole}`);
  }

  const permissions = findAllPermissions();
  const permCodes = new Set(permissions.map((p) => p.code));
  for (const expectedPerm of [
    'USER_MANAGE',
    'ROLE_MANAGE',
    'DATASOURCE_MANAGE',
    'SCHEMA_SCAN',
    'CLASSIFICATION_REVIEW',
    'POLICY_VIEW',
    'POLICY_MANAGE',
    'QUERY_EXECUTE',
    'AUDIT_VIEW',
    'AUDIT_VERIFY',
  ]) {
    assert.ok(permCodes.has(expectedPerm), `Missing default permission: ${expectedPerm}`);
  }

  // Deny by default for non-existent user or empty requirements
  assert.equal(evaluateUserPermissions(999999, ['POLICY_VIEW']).allowed, false);
  assert.equal(evaluateUserRoles(999999, ['ADMIN']).allowed, false);

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const pass = `UnitTest!${crypto.randomBytes(8).toString('hex')}`;
  const multiRoleUser = await provisionUser({
    username: `rbac_multi_${suffix}`,
    email: `rbac_multi_${suffix}@masklens.test`,
    password: pass,
    roleNames: ['SUPPORT', 'AUDITOR'],
  });

  try {
    // Union of SUPPORT (POLICY_VIEW, QUERY_EXECUTE) + AUDITOR (POLICY_VIEW, AUDIT_VIEW, AUDIT_VERIFY)
    assert.deepEqual(multiRoleUser.roles, ['AUDITOR', 'SUPPORT']);
    const unionDecision = evaluateUserPermissions(
      multiRoleUser.id,
      ['QUERY_EXECUTE', 'AUDIT_VIEW', 'AUDIT_VERIFY'],
      'ALL'
    );
    assert.equal(unionDecision.allowed, true);
    assert.equal(
      evaluateUserPermissions(multiRoleUser.id, ['ROLE_MANAGE'], 'ANY').allowed,
      false
    );
    assert.equal(evaluateUserPermissions(multiRoleUser.id, [], 'ALL').allowed, false);
    assert.equal(evaluateUserRoles(multiRoleUser.id, [], 'ANY').allowed, false);
    assert.equal(
      evaluateUserRoles(multiRoleUser.id, ['AUDITOR', 'SUPPORT'], 'ALL').allowed,
      true
    );
  } finally {
    db.prepare('DELETE FROM auth_users WHERE id = ?').run(multiRoleUser.id);
  }
});

test('Stage 7 RBAC API Integration Tests: Roles, Custom Roles, Multi-Role Assignment, Escalation Prevention, Last-Admin Protection & Audit Events', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `RbacInt!${crypto.randomBytes(8).toString('hex')}`;

  const preExistingAdmins = db
    .prepare<[], { cnt: number }>(
      `SELECT COUNT(DISTINCT u.id) AS cnt
       FROM auth_users u
       INNER JOIN rbac_user_roles ur ON ur.user_id = u.id
       INNER JOIN rbac_roles r ON r.id = ur.role_id
       WHERE r.name = 'ADMIN' COLLATE NOCASE AND u.account_status = 'ACTIVE'`
    )
    .get()?.cnt ?? 0;

  const adminUser = await provisionUser({
    username: `rbac_admin_${suffix}`,
    email: `rbac_admin_${suffix}@masklens.test`,
    password,
    roleNames: ['ADMIN'],
  });
  const secOfficer = await provisionUser({
    username: `rbac_secoff_${suffix}`,
    email: `rbac_secoff_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const analyst = await provisionUser({
    username: `rbac_analyst_${suffix}`,
    email: `rbac_analyst_${suffix}@masklens.test`,
    password,
    roleNames: ['ANALYST'],
  });
  const auditor = await provisionUser({
    username: `rbac_auditor_${suffix}`,
    email: `rbac_auditor_${suffix}@masklens.test`,
    password,
    roleNames: ['AUDITOR'],
  });

  const createdRoleIds: number[] = [];
  const createdUserIds: number[] = [adminUser.id, secOfficer.id, analyst.id, auditor.id];

  async function loginAs(username: string): Promise<string> {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: username, password }),
    });
    assert.equal(res.status, 200, `Login failed for ${username}`);
    const json = (await res.json()) as { data: { accessToken: string } };
    return json.data.accessToken;
  }

  try {
    // 1. Unauthenticated requests -> 401
    assert.equal((await fetch(`${BASE_URL}/api/rbac/roles`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/rbac/permissions`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/rbac/audit-events`)).status, 401);

    const adminToken = await loginAs(adminUser.username);
    const secOffToken = await loginAs(secOfficer.username);
    const analystToken = await loginAs(analyst.username);
    const auditorToken = await loginAs(auditor.username);

    // 2. Unauthorized access -> 403 (even if client sends forged role/permission fields)
    const analystRolesRes = await fetch(`${BASE_URL}/api/rbac/roles`, {
      headers: {
        Authorization: `Bearer ${analystToken}`,
        'x-roles': 'ADMIN',
      },
    });
    assert.equal(analystRolesRes.status, 403);

    const secOffRoleManageRes = await fetch(`${BASE_URL}/api/rbac/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secOffToken}`,
      },
      body: JSON.stringify({
        name: `FORBIDDEN_${suffix}`,
        description: 'Should fail without ROLE_MANAGE',
      }),
    });
    assert.equal(secOffRoleManageRes.status, 403);

    // 3. Privilege escalation prevention: analyst cannot assign ADMIN to self or provision admin user
    const adminRoleRow = findAllRoles().find((r) => r.name === 'ADMIN');
    assert.ok(adminRoleRow);

    const selfEscalateRes = await fetch(`${BASE_URL}/api/rbac/users/${analyst.id}/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${analystToken}`,
      },
      body: JSON.stringify({ roleName: 'ADMIN' }),
    });
    assert.equal(selfEscalateRes.status, 403);

    const unprivUserCreateRes = await fetch(`${BASE_URL}/api/auth/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${analystToken}`,
      },
      body: JSON.stringify({
        username: `escalate_${suffix}`,
        email: `escalate_${suffix}@masklens.test`,
        password,
        isAdmin: true,
        roleNames: ['ADMIN'],
      }),
    });
    assert.equal(unprivUserCreateRes.status, 403);

    // 4. List roles and permissions as ADMIN -> 200
    const rolesListRes = await fetch(`${BASE_URL}/api/rbac/roles`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(rolesListRes.status, 200);
    const rolesListJson = (await rolesListRes.json()) as {
      count: number;
      data: Array<{ id: number; name: string; permissions: string[] }>;
    };
    assert.ok(rolesListJson.count >= 6);

    const permsListRes = await fetch(`${BASE_URL}/api/rbac/permissions`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(permsListRes.status, 200);
    const permsListJson = (await permsListRes.json()) as { count: number };
    assert.ok(permsListJson.count >= 10);

    // 5. Create custom role, reject unknown permission (400), update custom role, update permissions
    const badPermRoleRes = await fetch(`${BASE_URL}/api/rbac/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: `BAD_ROLE_${suffix}`.toUpperCase(),
        description: 'Invalid perm',
        permissionCodes: ['NON_EXISTENT_PERM'],
      }),
    });
    assert.equal(badPermRoleRes.status, 400);

    const customRoleName = `USER_PROVISIONER_${suffix}`.toUpperCase();
    const createCustomRes = await fetch(`${BASE_URL}/api/rbac/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: customRoleName,
        description: 'Can manage user accounts only, not RBAC roles',
        permissionCodes: ['USER_MANAGE', 'POLICY_VIEW'],
      }),
    });
    assert.equal(createCustomRes.status, 201);
    const customRoleJson = (await createCustomRes.json()) as {
      data: { id: number; name: string; isSystem: boolean; permissions: string[] };
    };
    createdRoleIds.push(customRoleJson.data.id);
    assert.equal(customRoleJson.data.isSystem, false);
    assert.deepEqual(customRoleJson.data.permissions, ['POLICY_VIEW', 'USER_MANAGE']);

    // Update custom role description
    const updateCustomRes = await fetch(`${BASE_URL}/api/rbac/roles/${customRoleJson.data.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        description: 'Updated custom role description',
      }),
    });
    assert.equal(updateCustomRes.status, 200);

    // System role rename blocked (409)
    const renameSystemRes = await fetch(`${BASE_URL}/api/rbac/roles/${adminRoleRow.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'SUPER_ADMIN_RENAMED' }),
    });
    assert.equal(renameSystemRes.status, 409);

    // Cannot strip USER_MANAGE or ROLE_MANAGE from system ADMIN role (409)
    const stripAdminPermRes = await fetch(
      `${BASE_URL}/api/rbac/roles/${adminRoleRow.id}/permissions`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ permissionCodes: ['POLICY_VIEW'] }),
      }
    );
    assert.equal(stripAdminPermRes.status, 409);

    // Add permission to custom role
    const addPermRes = await fetch(
      `${BASE_URL}/api/rbac/roles/${customRoleJson.data.id}/permissions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ permissionCodes: ['AUDIT_VIEW'] }),
      }
    );
    assert.equal(addPermRes.status, 200);
    const addPermJson = (await addPermRes.json()) as { data: { permissions: string[] } };
    assert.deepEqual(addPermJson.data.permissions, ['AUDIT_VIEW', 'POLICY_VIEW', 'USER_MANAGE']);

    // 6. Assign custom role to user who only has USER_MANAGE (no ROLE_MANAGE), verify privilege escalation block on POST /api/auth/users
    const assignCustomRes = await fetch(`${BASE_URL}/api/rbac/users/${analyst.id}/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ roleId: customRoleJson.data.id }),
    });
    assert.equal(assignCustomRes.status, 200);
    const assignCustomJson = (await assignCustomRes.json()) as {
      data: { roles: Array<{ name: string }>; permissions: string[] };
    };
    assert.equal(assignCustomJson.data.roles.length, 2); // ANALYST + custom role

    // Analyst now has USER_MANAGE (via custom role) and can create normal user, but CANNOT escalate to ADMIN (no ROLE_MANAGE)
    const escalatedCreateRes = await fetch(`${BASE_URL}/api/auth/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${analystToken}`,
      },
      body: JSON.stringify({
        username: `priv_esc_target_${suffix}`,
        email: `priv_esc_target_${suffix}@masklens.test`,
        password,
        isAdmin: true,
      }),
    });
    assert.equal(escalatedCreateRes.status, 403);

    const normalCreateRes = await fetch(`${BASE_URL}/api/auth/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${analystToken}`,
      },
      body: JSON.stringify({
        username: `normal_created_${suffix}`,
        email: `normal_created_${suffix}@masklens.test`,
        password,
      }),
    });
    assert.equal(normalCreateRes.status, 201);
    const normalCreatedJson = (await normalCreateRes.json()) as { data: { id: number } };
    createdUserIds.push(normalCreatedJson.data.id);

    // 7. Permission integration on hardened Stage 3/4/5 endpoints:
    // ANALYST lacks SCHEMA_SCAN & AUDIT_VIEW -> 403; AUDITOR has POLICY_VIEW & AUDIT_VIEW -> 200; SECURITY_OFFICER has CLASSIFICATION_REVIEW -> 200
    assert.equal((await fetch(`${BASE_URL}/api/classification/results?tableName=branches`)).status, 401);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/schema/tables`, {
          headers: { Authorization: `Bearer ${analystToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/pii-detection/summary`, {
          headers: { Authorization: `Bearer ${analystToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/schema/tables`, {
          headers: { Authorization: `Bearer ${secOffToken}` },
        })
      ).status,
      200
    );

    const clsResultsRes = await fetch(`${BASE_URL}/api/classification/results?tableName=branches`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(clsResultsRes.status, 200);
    const clsResultsJson = (await clsResultsRes.json()) as {
      data: Array<{ id: number; tableName: string; columnName: string }>;
    };
    const regionCol = clsResultsJson.data.find((c) => c.columnName === 'region');
    assert.ok(regionCol);

    const auditorReviewRes = await fetch(`${BASE_URL}/api/classification/${regionCol.id}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auditorToken}`,
      },
      body: JSON.stringify({
        action: 'CHANGE',
        classification: 'PUBLIC',
        reason: 'Auditor does not have CLASSIFICATION_REVIEW permission.',
      }),
    });
    assert.equal(auditorReviewRes.status, 403);

    const secOffReviewRes = await fetch(`${BASE_URL}/api/classification/${regionCol.id}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secOffToken}`,
      },
      body: JSON.stringify({
        action: 'CHANGE',
        classification: 'PUBLIC',
        reason: 'Security officer reviews classification using RBAC CLASSIFICATION_REVIEW.',
      }),
    });
    assert.equal(secOffReviewRes.status, 200);

    // 8. Last-admin protection
    if (preExistingAdmins === 0) {
      // Currently adminUser is the sole active ADMIN -> removal must fail with 409
      const removeLastAdminRes = await fetch(
        `${BASE_URL}/api/rbac/users/${adminUser.id}/roles/${adminRoleRow.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      );
      assert.equal(removeLastAdminRes.status, 409);

      // Assign ADMIN to secOfficer temporarily, then removal from adminUser succeeds
      const promoteRes = await fetch(`${BASE_URL}/api/rbac/users/${secOfficer.id}/roles`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ roleId: adminRoleRow.id }),
      });
      assert.equal(promoteRes.status, 200);

      const demoteFirstRes = await fetch(
        `${BASE_URL}/api/rbac/users/${adminUser.id}/roles/${adminRoleRow.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${secOffToken}` },
        }
      );
      assert.equal(demoteFirstRes.status, 200);

      // Now secOfficer is the sole active ADMIN -> removing ADMIN from secOfficer must fail with 409
      const removeSecondLastRes = await fetch(
        `${BASE_URL}/api/rbac/users/${secOfficer.id}/roles/${adminRoleRow.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${secOffToken}` },
        }
      );
      assert.equal(removeSecondLastRes.status, 409);
    }

    // 9. Remove custom role from analyst -> verify analyst loses USER_MANAGE
    const removeCustomRes = await fetch(
      `${BASE_URL}/api/rbac/users/${analyst.id}/roles/${customRoleJson.data.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${secOffToken}` }, // secOff currently has ADMIN if preExistingAdmins===0, wait use token that still has ROLE_MANAGE!
      }
    );
    // Use secOffToken if adminUser was demoted above, otherwise adminToken
    assert.equal(
      removeCustomRes.status,
      preExistingAdmins === 0 ? 200 : 403
    );
    if (preExistingAdmins > 0) {
      const retryRemove = await fetch(
        `${BASE_URL}/api/rbac/users/${analyst.id}/roles/${customRoleJson.data.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      );
      assert.equal(retryRemove.status, 200);
    }

    // 10. Verify AUDITOR can read RBAC audit events and events recorded our changes
    const auditRes = await fetch(`${BASE_URL}/api/rbac/audit-events?limit=20`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as {
      count: number;
      data: Array<{ eventType: string; actorUsername: string; targetName: string }>;
    };
    const eventTypes = new Set(auditJson.data.map((e) => e.eventType));
    assert.ok(eventTypes.has('ROLE_CREATED'));
    assert.ok(eventTypes.has('ROLE_UPDATED'));
    assert.ok(eventTypes.has('ROLE_PERMISSIONS_UPDATED'));
    assert.ok(eventTypes.has('USER_ROLE_ASSIGNED'));
    assert.ok(eventTypes.has('USER_ROLE_REMOVED'));
  } finally {
    for (const roleId of createdRoleIds) {
      db.prepare('DELETE FROM rbac_roles WHERE id = ?').run(roleId);
    }
    const placeholders = createdUserIds.map(() => '?').join(', ');
    db.prepare(`DELETE FROM auth_users WHERE id IN (${placeholders})`).run(...createdUserIds);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `rbac_%${suffix}%`
    );
    db.prepare('DELETE FROM rbac_audit_events WHERE actor_username LIKE ?').run(`rbac_%${suffix}%`);
  }
});
