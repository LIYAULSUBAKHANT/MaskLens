import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { getAuthConfig } from '../../config/auth.config';
import { JwtAccessClaims } from './auth.types';

export function signAccessToken(user: { id: number; username: string }): {
  accessToken: string;
  tokenId: string;
  expiresInSeconds: number;
} {
  const cfg = getAuthConfig();
  const tokenId = crypto.randomUUID();

  const accessToken = jwt.sign(
    {
      username: user.username,
    },
    cfg.jwtSecret,
    {
      algorithm: 'HS256',
      subject: String(user.id),
      issuer: cfg.jwtIssuer,
      audience: cfg.jwtAudience,
      expiresIn: cfg.accessTokenExpiresInSeconds,
      jwtid: tokenId,
    }
  );

  return {
    accessToken,
    tokenId,
    expiresInSeconds: cfg.accessTokenExpiresInSeconds,
  };
}

export function verifyAccessToken(token: string): JwtAccessClaims {
  const cfg = getAuthConfig();

  const decoded = jwt.verify(token, cfg.jwtSecret, {
    algorithms: ['HS256'],
    issuer: cfg.jwtIssuer,
    audience: cfg.jwtAudience,
  });

  if (typeof decoded === 'string' || !decoded || typeof decoded.sub !== 'string') {
    throw new Error('Malformed JWT claims.');
  }

  const claims = decoded as jwt.JwtPayload;
  if (typeof claims.sub !== 'string' || typeof claims.username !== 'string' || typeof claims.jti !== 'string') {
    throw new Error('Missing required JWT claims.');
  }

  return {
    sub: claims.sub,
    username: claims.username,
    jti: claims.jti,
    iss: String(claims.iss ?? ''),
    aud: String(claims.aud ?? ''),
    iat: Number(claims.iat ?? 0),
    exp: Number(claims.exp ?? 0),
  };
}

export function generateRawRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
