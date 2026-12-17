import { Router } from 'express';
import { getDatabaseHealth } from '../controllers/database.controller';
import adapterRoutes from '../modules/database-adapters/database-adapter.routes';

const router = Router();

router.get('/health', getDatabaseHealth);
router.use('/adapters', adapterRoutes);

export default router;
