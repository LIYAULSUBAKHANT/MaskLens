export type AccountStatus = 'ACTIVE' | 'DISABLED' | 'LOCKED';

export interface SafeAuthUser {
  id: number;
  username: string;
  email: string;
  accountStatus: AccountStatus;
  isAdmin: boolean;
  roles: string[];
  permissions: string[];
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface AuthenticatedPrincipal {
  userId: number;
  username: string;
  email: string;
  accountStatus: AccountStatus;
  isAdmin: boolean;
  roles?: string[];
  permissions?: string[];
  tokenId?: string;
}

export interface JwtAccessClaims {
  sub: string;
  username: string;
  jti: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

export interface AuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  user: SafeAuthUser;
}

export interface CreateUserInput {
  username: string;
  email: string;
  password: string;
  isAdmin?: boolean;
  roleNames?: readonly string[];
  accountStatus?: AccountStatus;
}

export interface LoginInput {
  identifier: string;
  password: string;
}
