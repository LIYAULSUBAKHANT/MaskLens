import { Router } from 'express';
import {
  authenticateToken,
  createAuthRateLimiter,
  requirePermission,
} from '../../middleware/auth.middleware';
import {
  createUserByAdminHandler,
  loginHandler,
  logoutHandler,
  meHandler,
  refreshHandler,
} from './auth.controller';

const router = Router();
const authRateLimiter = createAuthRateLimiter();

router.post('/login', authRateLimiter, loginHandler);
router.post('/refresh', authRateLimiter, refreshHandler);
router.post('/logout', logoutHandler);
router.get('/me', authenticateToken, meHandler);
router.post('/users', authenticateToken, requirePermission('USER_MANAGE'), createUserByAdminHandler);

export default router;
