import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { getAuthConfig } from '../src/config/auth.config';
import { getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from '../src/modules/auth/password.service';
import {
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from '../src/modules/auth/token.service';
import { loginUser, provisionUser, TooManyRequestsError, UnauthorizedError } from '../src/modules/auth/auth.service';
import { ScanConflictError, InvalidInputError } from '../src/services/schema-scanner.service';

const BASE_URL = 'http://localhost:5000';

test('Stage 6 Password Security Tests: Argon2id hashing, verification, and passphrase support', async () => {
  const password = `BankVault!Pass_${crypto.randomBytes(6).toString('hex')}`;
  const hash = await hashPassword(password);

  assert.notEqual(hash, password);
  assert.ok(hash.startsWith('$argon2id$'), 'Expected Argon2id hash format');
  assert.equal(await verifyPassword(hash, password), true);
  assert.equal(await verifyPassword(hash, `${password}_wrong`), false);

  // Passphrases (14+ chars with spaces) must be accepted
  const passphrase = 'correct horse battery staple';
  assert.doesNotThrow(() => validatePasswordStrength(passphrase));
  const passphraseHash = await hashPassword(passphrase);
  assert.equal(await verifyPassword(passphraseHash, passphrase), true);

  // Weak/short passwords must be rejected
  assert.throws(() => validatePasswordStrength('short1'), InvalidInputError);
  assert.throws(() => validatePasswordStrength('onlylowercaseletters'), InvalidInputError);
});

test('Stage 6 JWT Claims & Refresh Hash Tests', () => {
  const { accessToken, tokenId, expiresInSeconds } = signAccessToken({
    id: 42,
    username: 'test_sec_admin',
  });
  assert.ok(tokenId.length > 0);
  assert.ok(expiresInSeconds >= 60 && expiresInSeconds <= 3600);

  const claims = verifyAccessToken(accessToken);
  assert.equal(claims.sub, '42');
  assert.equal(claims.username, 'test_sec_admin');

  const rawRefresh = crypto.randomBytes(48).toString('base64url');
  const hashed = hashRefreshToken(rawRefresh);
  assert.notEqual(hashed, rawRefresh);
  assert.equal(hashed.length, 64);
});

test('Stage 6 API Integration Tests: Login, Lockout, JWT, Refresh Rotation/Reuse, Logout & Stage 5 Admin Gate', async () => {
  initializeMetadataDatabase();
  const cfg = getAuthConfig();
  const db = getMetadataDatabase();

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const adminUsername = `auth_admin_${suffix}`;
  const adminEmail = `${adminUsername}@masklens.test`;
  const adminPassword = `AdminSec!${crypto.randomBytes(8).toString('hex')}`;

  const analystUsername = `auth_analyst_${suffix}`;
  const analystEmail = `${analystUsername}@masklens.test`;
  const analystPassword = `AnalystSec!${crypto.randomBytes(8).toString('hex')}`;

  const disabledUsername = `auth_disabled_${suffix}`;
  const disabledEmail = `${disabledUsername}@masklens.test`;
  const disabledPassword = `DisabledSec!${crypto.randomBytes(8).toString('hex')}`;

  const lockoutTestUsername = `auth_lockout_${suffix}`;

  const adminUser = await provisionUser({
    username: adminUsername,
    email: adminEmail,
    password: adminPassword,
    isAdmin: true,
    accountStatus: 'ACTIVE',
  });

  const analystUser = await provisionUser({
    username: analystUsername,
    email: analystEmail,
    password: analystPassword,
    isAdmin: false,
    accountStatus: 'ACTIVE',
  });

  const disabledUser = await provisionUser({
    username: disabledUsername,
    email: disabledEmail,
    password: disabledPassword,
    isAdmin: false,
    accountStatus: 'DISABLED',
  });

  let createdViaApiUserId: number | null = null;

  try {
    // 1. Duplicate user rejected
    await assert.rejects(
      () =>
        provisionUser({
          username: adminUsername,
          email: `other_${suffix}@masklens.test`,
          password: adminPassword,
          isAdmin: false,
        }),
      ScanConflictError
    );

    // 2. Database stores only Argon2id hash, never plaintext password
    const rawUserRow = db
      .prepare<[number], { password_hash: string }>('SELECT password_hash FROM auth_users WHERE id = ?')
      .get(adminUser.id);
    assert.ok(rawUserRow);
    assert.notEqual(rawUserRow.password_hash, adminPassword);
    assert.ok(rawUserRow.password_hash.startsWith('$argon2id$'));

    // 3. Invalid password vs unknown username vs disabled user -> identical generic 401
    const badPassRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: adminUsername, password: 'WrongPassword!123' }),
    });
    assert.equal(badPassRes.status, 401);
    const badPassJson = (await badPassRes.json()) as { success: boolean; message: string };

    const unknownUserRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: `missing_${suffix}`, password: 'WrongPassword!123' }),
    });
    assert.equal(unknownUserRes.status, 401);
    const unknownUserJson = (await unknownUserRes.json()) as { success: boolean; message: string };

    const disabledRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: disabledUsername, password: disabledPassword }),
    });
    assert.equal(disabledRes.status, 401);
    const disabledJson = (await disabledRes.json()) as { success: boolean; message: string };

    assert.equal(badPassJson.message, unknownUserJson.message);
    assert.equal(badPassJson.message, disabledJson.message);

    // 4. Valid login succeeds and returns safe profile + tokens
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: adminUsername, password: adminPassword }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as {
      success: boolean;
      data: {
        accessToken: string;
        refreshToken: string;
        tokenType: string;
        expiresInSeconds: number;
        user: Record<string, unknown>;
      };
    };
    assert.equal(loginJson.success, true);
    assert.equal(loginJson.data.tokenType, 'Bearer');
    assert.ok(loginJson.data.accessToken.length > 20);
    assert.ok(loginJson.data.refreshToken.length > 20);
    assert.equal('passwordHash' in loginJson.data.user, false);
    assert.equal('password_hash' in loginJson.data.user, false);

    // Verify DB stores SHA-256 hash of refreshToken, never plaintext refreshToken
    const rawRefreshRow = db
      .prepare<[number], { token_hash: string; revoked_at: string | null }>(
        'SELECT token_hash, revoked_at FROM auth_refresh_tokens WHERE user_id = ? ORDER BY id DESC LIMIT 1'
      )
      .get(adminUser.id);
    assert.ok(rawRefreshRow);
    assert.notEqual(rawRefreshRow.token_hash, loginJson.data.refreshToken);
    assert.equal(rawRefreshRow.token_hash, hashRefreshToken(loginJson.data.refreshToken));

    // 5. JWT middleware tests on GET /api/auth/me
    assert.equal((await fetch(`${BASE_URL}/api/auth/me`)).status, 401);

    const meRes = await fetch(`${BASE_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.data.accessToken}` },
    });
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as { data: { username: string; isAdmin: boolean } };
    assert.equal(meJson.data.username, adminUsername);
    assert.equal(meJson.data.isAdmin, true);

    const badSigToken = jwt.sign({ username: adminUsername }, 'wrong-signing-secret-that-must-fail', {
      algorithm: 'HS256',
      subject: String(adminUser.id),
      issuer: cfg.jwtIssuer,
      audience: cfg.jwtAudience,
      expiresIn: 600,
      jwtid: crypto.randomUUID(),
    });
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/me`, {
          headers: { Authorization: `Bearer ${badSigToken}` },
        })
      ).status,
      401
    );

    const expiredToken = jwt.sign({ username: adminUsername }, cfg.jwtSecret, {
      algorithm: 'HS256',
      subject: String(adminUser.id),
      issuer: cfg.jwtIssuer,
      audience: cfg.jwtAudience,
      expiresIn: -30,
      jwtid: crypto.randomUUID(),
    });
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/me`, {
          headers: { Authorization: `Bearer ${expiredToken}` },
        })
      ).status,
      401
    );

    const wrongAudienceToken = jwt.sign({ username: adminUsername }, cfg.jwtSecret, {
      algorithm: 'HS256',
      subject: String(adminUser.id),
      issuer: cfg.jwtIssuer,
      audience: 'wrong-audience',
      expiresIn: 600,
      jwtid: crypto.randomUUID(),
    });
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/me`, {
          headers: { Authorization: `Bearer ${wrongAudienceToken}` },
        })
      ).status,
      401
    );

    // Disabled user's existing JWT must be rejected
    const disabledJwt = signAccessToken({ id: disabledUser.id, username: disabledUser.username });
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/me`, {
          headers: { Authorization: `Bearer ${disabledJwt.accessToken}` },
        })
      ).status,
      401
    );

    // 6. Refresh token rotation & reuse detection
    const refreshRes = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: loginJson.data.refreshToken }),
    });
    assert.equal(refreshRes.status, 200);
    const rotatedJson = (await refreshRes.json()) as {
      data: { accessToken: string; refreshToken: string };
    };
    assert.notEqual(rotatedJson.data.refreshToken, loginJson.data.refreshToken);

    // Reusing old rotated refresh token must fail (401) AND revoke entire token family
    const reuseRes = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: loginJson.data.refreshToken }),
    });
    assert.equal(reuseRes.status, 401);

    // Because family was revoked on reuse detection, even the newer rotated token must now fail
    const revokedFamilyRes = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: rotatedJson.data.refreshToken }),
    });
    assert.equal(revokedFamilyRes.status, 401);

    // 7. Fresh login -> Logout revokes refresh token -> subsequent refresh rejected
    const login2Res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: analystUsername, password: analystPassword }),
    });
    assert.equal(login2Res.status, 200);
    const analystTokens = (await login2Res.json()) as {
      data: { accessToken: string; refreshToken: string };
    };

    // 8. User provisioning endpoint requires admin (analyst -> 403, admin -> 201)
    const apiNewUsername = `api_user_${suffix}`;
    const apiNewPassword = `ApiUserSec!${crypto.randomBytes(6).toString('hex')}`;
    const nonAdminProvisionRes = await fetch(`${BASE_URL}/api/auth/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${analystTokens.data.accessToken}`,
      },
      body: JSON.stringify({
        username: apiNewUsername,
        email: `${apiNewUsername}@masklens.test`,
        password: apiNewPassword,
        isAdmin: false,
      }),
    });
    assert.equal(nonAdminProvisionRes.status, 403);

    const adminProvisionRes = await fetch(`${BASE_URL}/api/auth/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rotatedJson.data.accessToken}`,
      },
      body: JSON.stringify({
        username: apiNewUsername,
        email: `${apiNewUsername}@masklens.test`,
        password: apiNewPassword,
        isAdmin: false,
      }),
    });
    assert.equal(adminProvisionRes.status, 201);
    const createdApiUserJson = (await adminProvisionRes.json()) as { data: { id: number } };
    createdViaApiUserId = createdApiUserJson.data.id;

    // Logout revokes analyst's refresh token
    const logoutRes = await fetch(`${BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: analystTokens.data.refreshToken }),
    });
    assert.equal(logoutRes.status, 200);

    const postLogoutRefresh = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: analystTokens.data.refreshToken }),
    });
    assert.equal(postLogoutRefresh.status, 401);

    // 9. Expired refresh token rejected
    const expiredRawRefresh = crypto.randomBytes(32).toString('base64url');
    db.prepare(
      `INSERT INTO auth_refresh_tokens (user_id, token_family_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?)`
    ).run(
      adminUser.id,
      crypto.randomUUID(),
      hashRefreshToken(expiredRawRefresh),
      new Date(Date.now() - 60_000).toISOString()
    );
    const expiredRefreshRes = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: expiredRawRefresh }),
    });
    assert.equal(expiredRefreshRes.status, 401);

    // 10. Temporary lockout threshold enforcement (after threshold failed attempts -> 429)
    const firstLockAttempt = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: lockoutTestUsername, password: 'WrongPassword!123' }),
    });
    assert.equal(firstLockAttempt.status, 401);

    for (let i = 1; i < cfg.lockoutThreshold; i += 1) {
      await assert.rejects(
        () => loginUser({ identifier: lockoutTestUsername, password: 'WrongPassword!123' }),
        UnauthorizedError
      );
    }

    await assert.rejects(
      () => loginUser({ identifier: lockoutTestUsername, password: 'WrongPassword!123' }),
      TooManyRequestsError
    );

    const lockedRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: lockoutTestUsername, password: 'WrongPassword!123' }),
    });
    assert.equal(lockedRes.status, 429);

    // 11. Stage 1-5 health & hardened RBAC regression check (401 unauth, 403 unauthorized, 200 authorized)
    assert.equal((await fetch(`${BASE_URL}/api/health`)).status, 200);
    assert.equal((await fetch(`${BASE_URL}/api/database/health`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/schema/latest`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/pii-detection/latest`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/classification/latest`)).status, 401);

    // Zero-role non-admin user gets 403 on database health and hardened admin endpoints
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/database/health`, {
          headers: { Authorization: `Bearer ${analystTokens.data.accessToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/schema/latest`, {
          headers: { Authorization: `Bearer ${analystTokens.data.accessToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/pii-detection/latest`, {
          headers: { Authorization: `Bearer ${analystTokens.data.accessToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/classification/latest`, {
          headers: { Authorization: `Bearer ${analystTokens.data.accessToken}` },
        })
      ).status,
      403
    );

    // Authorized admin token -> 200
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/database/health`, {
          headers: { Authorization: `Bearer ${rotatedJson.data.accessToken}` },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/schema/latest`, {
          headers: { Authorization: `Bearer ${rotatedJson.data.accessToken}` },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/pii-detection/latest`, {
          headers: { Authorization: `Bearer ${rotatedJson.data.accessToken}` },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/classification/latest`, {
          headers: { Authorization: `Bearer ${rotatedJson.data.accessToken}` },
        })
      ).status,
      200
    );
  } finally {
    const idsToDelete = [adminUser.id, analystUser.id, disabledUser.id];
    if (createdViaApiUserId !== null) {
      idsToDelete.push(createdViaApiUserId);
    }
    const placeholders = idsToDelete.map(() => '?').join(', ');
    db.prepare(`DELETE FROM auth_users WHERE id IN (${placeholders})`).run(...idsToDelete);
    db.prepare(
      'DELETE FROM auth_login_attempts WHERE normalized_username IN (?, ?, ?, ?)'
    ).run(
      adminUsername.toLowerCase(),
      analystUsername.toLowerCase(),
      disabledUsername.toLowerCase(),
      lockoutTestUsername.toLowerCase()
    );
  }
});
