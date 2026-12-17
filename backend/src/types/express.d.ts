import { AuthenticatedPrincipal } from '../modules/auth/auth.types';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedPrincipal;
    }
  }
}

export {};
